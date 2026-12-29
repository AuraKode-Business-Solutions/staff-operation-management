/**
 * Phase 4 domain service: shift templates, branch holidays, rosters,
 * immutable published revisions, conflict detection, coverage summary,
 * shift swaps, notifications, and Phase 5 attendance schedule resolver.
 */

import { randomUUID } from "node:crypto";
import type {
  AssignmentKind,
  Prisma,
  PrismaClient,
  ShiftType,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { requireCapability } from "../organizations/capabilities";
import {
  resolveEffectivePolicy,
  type PolicyVersionRecord,
} from "../policies/resolver";
import {
  buildCoverageSummary,
  detectRosterConflicts,
  expandRotationPattern,
  type ConflictAssignmentInput,
  type ConflictHolidayInput,
} from "./conflicts";
import {
  addDaysIso,
  computeShiftWindow,
  isValidIsoDate,
  isValidTimeHHMM,
  listDatesInRange,
  parseTimeToMinutes,
  type SplitSegment,
} from "./time";

const SHIFT_TYPES = [
  "FIXED",
  "FLEXIBLE",
  "ROTATING",
  "SPLIT",
  "OVERNIGHT",
] as const;

const splitSegmentSchema = z
  .object({
    startTime: z.string().refine(isValidTimeHHMM, "Use HH:mm format."),
    endTime: z.string().refine(isValidTimeHHMM, "Use HH:mm format."),
  })
  .refine(
    (s) => s.startTime !== s.endTime,
    "Segment start and end cannot match.",
  );

export const createShiftTemplateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, dashes, or underscores."),
    name: z.string().trim().min(2).max(80),
    shiftType: z.enum(SHIFT_TYPES),
    workplaceId: z.string().uuid().optional().nullable(),
    startTime: z.string().refine(isValidTimeHHMM, "Use HH:mm (24-hour) format."),
    endTime: z.string().refine(isValidTimeHHMM, "Use HH:mm (24-hour) format."),
    splitSegments: z.array(splitSegmentSchema).min(2).max(4).optional().nullable(),
    flexibleWindowMinutes: z.number().int().min(15).max(480).optional().nullable(),
    minimumHeadcount: z.number().int().min(0).max(500).default(1),
    breakMinutes: z.number().int().min(0).max(240).default(0),
    color: z
      .enum(["teal", "blue", "amber", "violet", "rose", "slate"])
      .default("teal"),
    policyVersionId: z.string().uuid().optional().nullable(),
  })
  .refine(
    (d) =>
      d.shiftType !== "SPLIT" ||
      (Array.isArray(d.splitSegments) && d.splitSegments.length >= 2),
    {
      message: "Split shifts need at least 2 time blocks.",
      path: ["splitSegments"],
    },
  );

export const createHolidaySchema = z.object({
  workplaceId: z.string().uuid().optional().nullable(),
  holidayDate: z.string().refine(isValidIsoDate, "Use YYYY-MM-DD date format."),
  name: z.string().trim().min(2).max(100),
  isRecurring: z.boolean().default(false),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const createRosterSchema = z
  .object({
    workplaceId: z.string().uuid(),
    name: z.string().trim().min(2).max(120),
    startDate: z.string().refine(isValidIsoDate, "Use YYYY-MM-DD date format."),
    endDate: z.string().refine(isValidIsoDate, "Use YYYY-MM-DD date format."),
  })
  .refine((d) => d.endDate >= d.startDate, {
    message: "End date must be on or after start date.",
    path: ["endDate"],
  })
  .refine((d) => listDatesInRange(d.startDate, d.endDate).length <= 31, {
    message: "Roster range cannot exceed 31 days.",
    path: ["endDate"],
  });

export const upsertAssignmentSchema = z
  .object({
    employeeId: z.string().uuid(),
    workDate: z.string().refine(isValidIsoDate, "Use YYYY-MM-DD date format."),
    kind: z.enum(["SHIFT", "WEEKLY_OFF", "HOLIDAY"]).default("SHIFT"),
    shiftTemplateId: z.string().uuid().optional().nullable(),
    policyVersionId: z.string().uuid().optional().nullable(),
    notes: z.string().trim().max(300).optional().nullable(),
    replaceExistingForDay: z.boolean().default(false),
  })
  .refine((d) => d.kind !== "SHIFT" || Boolean(d.shiftTemplateId), {
    message: "Choose a shift type when scheduling a shift.",
    path: ["shiftTemplateId"],
  });

export const applyRotationSchema = z.object({
  employeeIds: z.array(z.string().uuid()).min(1).max(100),
  pattern: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("SHIFT"), shiftTemplateId: z.string().uuid() }),
        z.object({ kind: z.literal("WEEKLY_OFF") }),
      ]),
    )
    .min(1)
    .max(28),
  staggerByEmployee: z.boolean().default(false),
  replaceExisting: z.boolean().default(true),
});

export const publishRosterSchema = z.object({
  notes: z.string().trim().max(400).optional().nullable(),
  acknowledgeWarnings: z.boolean().default(true),
});

export const createSwapRequestSchema = z.object({
  requesterAssignmentId: z.string().uuid(),
  targetAssignmentId: z.string().uuid(),
  reason: z.string().trim().min(3).max(400),
});

export const reviewSwapRequestSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  decisionNote: z.string().trim().max(400).optional().nullable(),
});

function dateToIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isoToDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function assertCanAccessWorkplace(
  actor: ActorScope,
  workplaceId: string | null,
  action: "read" | "write",
) {
  if (hasPermission(actor.role, "roster:read:all") && action === "read") {
    return;
  }
  if (
    action === "write" &&
    (actor.role === "OWNER" ||
      actor.role === "ADMIN" ||
      actor.role === "HR_PAYROLL")
  ) {
    return;
  }
  if (actor.role === "MANAGER") {
    if (!actor.workplaceId || workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only manage schedules for your assigned branch.",
      );
    }
    return;
  }
  throw new AppError(
    "FORBIDDEN",
    "You do not have permission to access this branch schedule.",
  );
}

function toPolicyVersionRecords(
  rows: Array<{
    id: string;
    organizationId: string;
    domain: "ATTENDANCE" | "LEAVE" | "PAYROLL";
    scopeType:
      | "ORGANIZATION"
      | "WORKPLACE"
      | "DEPARTMENT"
      | "EMPLOYEE"
      | "SHIFT_ASSIGNMENT";
    scopeId: string | null;
    name: string;
    version: number;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    effectiveFrom: Date;
    effectiveTo: Date | null;
    rules: Prisma.JsonValue;
  }>,
): PolicyVersionRecord[] {
  return rows.map((p) => ({
    id: p.id,
    organizationId: p.organizationId,
    domain: p.domain,
    scopeType: p.scopeType,
    scopeId: p.scopeId,
    name: p.name,
    version: p.version,
    status: p.status,
    effectiveFrom: dateToIso(p.effectiveFrom),
    effectiveTo: p.effectiveTo ? dateToIso(p.effectiveTo) : null,
    rules: (p.rules && typeof p.rules === "object" && !Array.isArray(p.rules)
      ? p.rules
      : {}) as Record<string, unknown>,
  }));
}

async function resolvePolicySnapshotTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  params: {
    workDate: string;
    employeeId: string;
    departmentId: string | null;
    workplaceId: string;
    policyVersionId: string | null;
  },
  allPublishedPolicies?: PolicyVersionRecord[],
) {
  const policies =
    allPublishedPolicies ??
    toPolicyVersionRecords(
      await tx.policyVersion.findMany({
        where: {
          organizationId,
          domain: "ATTENDANCE",
          status: "PUBLISHED",
        },
      }),
    );

  // If an explicit shift policy override ID was provided, match its scopeId or ID.
  const explicitPolicy = params.policyVersionId
    ? policies.find((p) => p.id === params.policyVersionId)
    : undefined;

  const result = resolveEffectivePolicy({
    domain: "ATTENDANCE",
    date: params.workDate,
    employeeId: params.employeeId,
    departmentId: params.departmentId,
    workplaceId: params.workplaceId,
    shiftAssignedPolicyId: explicitPolicy?.scopeId ?? null,
    policies,
  });

  // If explicit shift policy ID is attached directly and wasn't matched as SHIFT_ASSIGNMENT scope,
  // apply its rules on top so Phase 4 explicit shift policy linkage is honored deterministically.
  if (explicitPolicy && explicitPolicy.effectiveFrom <= params.workDate && (!explicitPolicy.effectiveTo || explicitPolicy.effectiveTo >= params.workDate)) {
    const merged = { ...result.resolved, ...explicitPolicy.rules };
    const sources = { ...result.sources };
    for (const key of Object.keys(explicitPolicy.rules)) {
      sources[key] = {
        scopeType: "SHIFT_ASSIGNMENT",
        scopeId: explicitPolicy.scopeId ?? explicitPolicy.id,
        policyId: explicitPolicy.id,
        policyName: explicitPolicy.name,
        version: explicitPolicy.version,
        effectiveFrom: explicitPolicy.effectiveFrom,
        effectiveTo: explicitPolicy.effectiveTo,
      };
    }
    return {
      ...result,
      resolved: merged,
      sources,
      explicitPolicyRef: {
        id: explicitPolicy.id,
        name: explicitPolicy.name,
        version: explicitPolicy.version,
        effectiveFrom: explicitPolicy.effectiveFrom,
        effectiveTo: explicitPolicy.effectiveTo,
      },
    };
  }

  return {
    ...result,
    explicitPolicyRef: explicitPolicy
      ? {
          id: explicitPolicy.id,
          name: explicitPolicy.name,
          version: explicitPolicy.version,
          effectiveFrom: explicitPolicy.effectiveFrom,
          effectiveTo: explicitPolicy.effectiveTo,
        }
      : null,
  };
}

async function createRosterRevisionTx(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    rosterId: string;
    workplaceId: string;
    publishedByUserId: string;
    sourceAction: "PUBLISH" | "REVISE" | "SWAP_APPROVED";
    notes?: string | null;
    summaryExtra?: Record<string, unknown>;
    notifyType?: string;
    notifyTitle?: string;
    notifyBody?: string;
    onlyNotifyEmployeeIds?: string[];
  },
) {
  const roster = await tx.roster.findUnique({
    where: { id: params.rosterId },
    include: {
      assignments: {
        include: {
          employee: {
            select: {
              id: true,
              userId: true,
              fullName: true,
              departmentId: true,
            },
          },
        },
        orderBy: [{ workDate: "asc" }, { startAtUtc: "asc" }],
      },
    },
  });
  if (!roster || roster.organizationId !== params.organizationId) {
    throw new AppError("NOT_FOUND", "Roster not found.");
  }

  const nextRev = roster.currentRevision + 1;
  const now = new Date();

  const publishedPolicies = toPolicyVersionRecords(
    await tx.policyVersion.findMany({
      where: {
        organizationId: params.organizationId,
        domain: "ATTENDANCE",
        status: "PUBLISHED",
      },
    }),
  );

  const revision = await tx.rosterRevision.create({
    data: {
      id: randomUUID(),
      organizationId: params.organizationId,
      rosterId: roster.id,
      revisionNumber: nextRev,
      sourceAction: params.sourceAction,
      publishedByUserId: params.publishedByUserId,
      publishedAt: now,
      notes: params.notes ?? null,
      summary: {
        totalAssignments: roster.assignments.length,
        shifts: roster.assignments.filter((a) => a.kind === "SHIFT").length,
        weeklyOffs: roster.assignments.filter((a) => a.kind === "WEEKLY_OFF").length,
        holidays: roster.assignments.filter((a) => a.kind === "HOLIDAY").length,
        ...(params.summaryExtra ?? {}),
      } as Prisma.InputJsonValue,
    },
  });

  // Append immutable snapshots for every assignment in this revision.
  for (const a of roster.assignments) {
    const workDateIso = dateToIso(a.workDate);
    let snapshot: Record<string, unknown> = {};
    if (a.kind === "SHIFT") {
      try {
        snapshot = (await resolvePolicySnapshotTx(
          tx,
          params.organizationId,
          {
            workDate: workDateIso,
            employeeId: a.employeeId,
            departmentId: a.employee.departmentId,
            workplaceId: a.workplaceId,
            policyVersionId: a.policyVersionId,
          },
          publishedPolicies,
        )) as unknown as Record<string, unknown>;
      } catch {
        snapshot = {};
      }
    }

    await tx.shiftAssignmentRevision.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        rosterRevisionId: revision.id,
        rosterId: roster.id,
        revisionNumber: nextRev,
        sourceAction: params.sourceAction,
        shiftAssignmentId: a.id,
        employeeId: a.employeeId,
        workplaceId: a.workplaceId,
        workDate: a.workDate,
        kind: a.kind,
        shiftTemplateId: a.shiftTemplateId,
        timezone: a.timezone,
        startAtUtc: a.startAtUtc,
        endAtUtc: a.endAtUtc,
        crossesMidnight: a.crossesMidnight,
        shiftName: a.shiftName,
        shiftType: a.shiftType,
        startTimeLocal: a.startTimeLocal,
        endTimeLocal: a.endTimeLocal,
        splitSegments:
          a.splitSegments === null
            ? undefined
            : (a.splitSegments as Prisma.InputJsonValue),
        policyVersionId: a.policyVersionId,
        resolvedPolicySnapshot: snapshot as Prisma.InputJsonValue,
        publishedAt: now,
      },
    });
  }

  await tx.roster.update({
    where: { id: roster.id },
    data: {
      status: "PUBLISHED",
      currentRevision: nextRev,
      hasUnpublishedChanges: false,
      publishedAt: now,
      publishedByUserId: params.publishedByUserId,
    },
  });

  // Notify affected employees with linked user accounts.
  const notifiedIds = new Set<string>();
  const allowSet = params.onlyNotifyEmployeeIds
    ? new Set(params.onlyNotifyEmployeeIds)
    : null;

  for (const a of roster.assignments) {
    if (allowSet && !allowSet.has(a.employeeId)) continue;
    if (notifiedIds.has(a.employeeId)) continue;
    notifiedIds.add(a.employeeId);

    const nType =
      params.notifyType ?? (nextRev === 1 ? "ROSTER_PUBLISHED" : "ROSTER_REVISED");
    const nTitle =
      params.notifyTitle ??
      (nextRev === 1
        ? `Schedule published: ${roster.name}`
        : `Schedule updated (v${nextRev}): ${roster.name}`);
    const nBody =
      params.notifyBody ??
      `Your schedule for ${dateToIso(roster.startDate)} to ${dateToIso(roster.endDate)} is ready to view.`;

    await tx.notification.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        recipientUserId: a.employee.userId,
        employeeId: a.employeeId,
        type: nType,
        title: nTitle,
        body: nBody,
        entityType: "roster",
        entityId: roster.id,
        status: "UNREAD",
      },
    });
  }

  return revision;
}

/* ========================================================================== */
/* Shift Templates                                                            */
/* ========================================================================== */

export async function listShiftTemplatesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  workplaceId?: string | null,
) {
  if (
    !hasPermission(actor.role, "roster:read:all") &&
    !hasPermission(actor.role, "roster:read:branch") &&
    !hasPermission(actor.role, "roster:read:self")
  ) {
    throw new AppError("FORBIDDEN", "Cannot view shift templates.");
  }

  return withTenantContext(prisma, actor.organizationId, (tx) => {
    const where: Prisma.ShiftTemplateWhereInput = {
      organizationId: actor.organizationId,
    };
    if (actor.role === "MANAGER" && actor.workplaceId) {
      where.OR = [{ workplaceId: null }, { workplaceId: actor.workplaceId }];
    } else if (workplaceId) {
      where.OR = [{ workplaceId: null }, { workplaceId }];
    }
    return tx.shiftTemplate.findMany({
      where,
      include: {
        workplace: { select: { id: true, name: true, code: true } },
        policyVersion: {
          select: { id: true, name: true, version: true, status: true },
        },
      },
      orderBy: [{ isActive: "desc" }, { code: "asc" }],
    });
  });
}

export async function createShiftTemplate(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createShiftTemplateSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "create shift types",
  );
  const data = createShiftTemplateSchema.parse(input);
  assertCanAccessWorkplace(actor, data.workplaceId ?? null, "write");

  const startM = parseTimeToMinutes(data.startTime);
  const endM = parseTimeToMinutes(data.endTime);
  const crossesMidnight =
    data.shiftType === "OVERNIGHT" || endM <= startM;

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    if (data.workplaceId) {
      const wp = await tx.workplace.findFirst({
        where: { id: data.workplaceId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!wp) throw new AppError("VALIDATION_ERROR", "Selected branch not found.");
    }
    if (data.policyVersionId) {
      const pv = await tx.policyVersion.findFirst({
        where: { id: data.policyVersionId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!pv) {
        throw new AppError("VALIDATION_ERROR", "Selected policy version not found.");
      }
    }

    const existing = await tx.shiftTemplate.findFirst({
      where: {
        organizationId: actor.organizationId,
        code: data.code.toUpperCase(),
      },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(
        "CONFLICT",
        `A shift type with code "${data.code.toUpperCase()}" already exists.`,
      );
    }

    const created = await tx.shiftTemplate.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: data.workplaceId ?? null,
        code: data.code.toUpperCase(),
        name: data.name,
        shiftType: data.shiftType as ShiftType,
        startTime: data.startTime,
        endTime: data.endTime,
        crossesMidnight,
        splitSegments: data.splitSegments
          ? (data.splitSegments as Prisma.InputJsonValue)
          : undefined,
        flexibleWindowMinutes: data.flexibleWindowMinutes ?? null,
        minimumHeadcount: data.minimumHeadcount,
        breakMinutes: data.breakMinutes,
        color: data.color,
        policyVersionId: data.policyVersionId ?? null,
      },
      include: {
        workplace: { select: { id: true, name: true, code: true } },
        policyVersion: {
          select: { id: true, name: true, version: true, status: true },
        },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "shift_template.created",
      entityType: "shift_template",
      entityId: created.id,
      metadata: {
        code: created.code,
        shiftType: created.shiftType,
        crossesMidnight: created.crossesMidnight,
        workplaceId: created.workplaceId,
      },
      correlationId,
    });

    return created;
  });
}

/* ========================================================================== */
/* Branch & Organization Holidays                                             */
/* ========================================================================== */

export async function listHolidaysForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  filters?: { workplaceId?: string | null; from?: string; to?: string },
) {
  return withTenantContext(prisma, actor.organizationId, (tx) => {
    const where: Prisma.BranchHolidayWhereInput = {
      organizationId: actor.organizationId,
    };
    if (actor.role === "MANAGER" && actor.workplaceId) {
      where.OR = [{ workplaceId: null }, { workplaceId: actor.workplaceId }];
    } else if (filters?.workplaceId) {
      where.OR = [{ workplaceId: null }, { workplaceId: filters.workplaceId }];
    }
    if (filters?.from && isValidIsoDate(filters.from)) {
      where.holidayDate = {
        ...(where.holidayDate as object),
        gte: isoToDate(filters.from),
      };
    }
    if (filters?.to && isValidIsoDate(filters.to)) {
      where.holidayDate = {
        ...(where.holidayDate as object),
        lte: isoToDate(filters.to),
      };
    }
    return tx.branchHoliday.findMany({
      where,
      include: {
        workplace: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ holidayDate: "asc" }],
    });
  });
}

export async function createHoliday(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createHolidaySchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:holiday:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "add branch holidays",
  );
  const data = createHolidaySchema.parse(input);
  assertCanAccessWorkplace(actor, data.workplaceId ?? null, "write");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    if (data.workplaceId) {
      const wp = await tx.workplace.findFirst({
        where: { id: data.workplaceId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!wp) throw new AppError("VALIDATION_ERROR", "Selected branch not found.");
    }

    const dup = await tx.branchHoliday.findFirst({
      where: {
        organizationId: actor.organizationId,
        workplaceId: data.workplaceId ?? null,
        holidayDate: isoToDate(data.holidayDate),
      },
      select: { id: true },
    });
    if (dup) {
      throw new AppError(
        "CONFLICT",
        `A holiday is already set on ${data.holidayDate} for this scope.`,
      );
    }

    const created = await tx.branchHoliday.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: data.workplaceId ?? null,
        holidayDate: isoToDate(data.holidayDate),
        name: data.name,
        isRecurring: data.isRecurring,
        notes: data.notes ?? null,
      },
      include: {
        workplace: { select: { id: true, name: true, code: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "holiday.created",
      entityType: "branch_holiday",
      entityId: created.id,
      metadata: {
        holidayDate: data.holidayDate,
        workplaceId: created.workplaceId,
        name: created.name,
      },
      correlationId,
    });

    return created;
  });
}

export async function deleteHoliday(
  prisma: PrismaClient,
  actor: ActorScope,
  holidayId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:holiday:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "remove branch holidays",
  );
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.branchHoliday.findUnique({
      where: { id: holidayId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Holiday not found.");
    }
    assertCanAccessWorkplace(actor, existing.workplaceId, "write");
    await tx.branchHoliday.delete({ where: { id: holidayId } });
    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "holiday.deleted",
      entityType: "branch_holiday",
      entityId: holidayId,
      metadata: { holidayDate: dateToIso(existing.holidayDate), name: existing.name },
      correlationId,
    });
    return { deleted: true, id: holidayId };
  });
}

/* ========================================================================== */
/* Rosters, Assignments, Conflicts, Coverage & Publishing                     */
/* ========================================================================== */

export async function listRostersForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  workplaceId?: string | null,
) {
  if (
    !hasPermission(actor.role, "roster:read:all") &&
    !hasPermission(actor.role, "roster:read:branch")
  ) {
    throw new AppError(
      "FORBIDDEN",
      "Employees should view their published schedule on My Schedule.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.RosterWhereInput = {
      organizationId: actor.organizationId,
    };
    if (actor.role === "MANAGER") {
      if (!actor.workplaceId) return [];
      where.workplaceId = actor.workplaceId;
    } else if (workplaceId) {
      where.workplaceId = workplaceId;
    }

    return tx.roster.findMany({
      where,
      include: {
        workplace: {
          select: { id: true, name: true, code: true, timezone: true },
        },
        _count: { select: { assignments: true, revisions: true } },
      },
      orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    });
  });
}

export async function createRoster(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createRosterSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "create a roster",
  );
  const data = createRosterSchema.parse(input);
  assertCanAccessWorkplace(actor, data.workplaceId, "write");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const wp = await tx.workplace.findFirst({
      where: { id: data.workplaceId, organizationId: actor.organizationId },
      select: { id: true, name: true, timezone: true },
    });
    if (!wp) throw new AppError("VALIDATION_ERROR", "Selected branch not found.");

    const created = await tx.roster.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: wp.id,
        name: data.name,
        startDate: isoToDate(data.startDate),
        endDate: isoToDate(data.endDate),
        timezone: wp.timezone,
        status: "DRAFT",
        currentRevision: 0,
        createdByUserId: actor.userId,
      },
      include: {
        workplace: {
          select: { id: true, name: true, code: true, timezone: true },
        },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "roster.created",
      entityType: "roster",
      entityId: created.id,
      metadata: {
        workplaceId: wp.id,
        startDate: data.startDate,
        endDate: data.endDate,
        timezone: wp.timezone,
      },
      correlationId,
    });

    return created;
  });
}

export async function getRosterDetailForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
) {
  if (
    !hasPermission(actor.role, "roster:read:all") &&
    !hasPermission(actor.role, "roster:read:branch")
  ) {
    throw new AppError(
      "FORBIDDEN",
      "You cannot view draft or full branch rosters.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const roster = await tx.roster.findUnique({
      where: { id: rosterId },
      include: {
        workplace: {
          select: { id: true, name: true, code: true, timezone: true },
        },
        assignments: {
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                departmentId: true,
              },
            },
            shiftTemplate: {
              select: {
                id: true,
                code: true,
                name: true,
                shiftType: true,
                color: true,
                minimumHeadcount: true,
              },
            },
            policyVersion: {
              select: { id: true, name: true, version: true },
            },
          },
          orderBy: [{ workDate: "asc" }, { startAtUtc: "asc" }],
        },
        revisions: {
          include: {
            publishedBy: { select: { id: true, displayName: true, email: true } },
            _count: { select: { assignments: true } },
          },
          orderBy: { revisionNumber: "desc" },
        },
      },
    });
    if (!roster || roster.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Roster not found.");
    }
    assertCanAccessWorkplace(actor, roster.workplaceId, "read");

    const dates = listDatesInRange(
      dateToIso(roster.startDate),
      dateToIso(roster.endDate),
    );

    const [holidays, templates] = await Promise.all([
      tx.branchHoliday.findMany({
        where: {
          organizationId: actor.organizationId,
          holidayDate: { gte: roster.startDate, lte: roster.endDate },
          OR: [{ workplaceId: null }, { workplaceId: roster.workplaceId }],
        },
      }),
      tx.shiftTemplate.findMany({
        where: {
          organizationId: actor.organizationId,
          isActive: true,
          OR: [{ workplaceId: null }, { workplaceId: roster.workplaceId }],
        },
      }),
    ]);

    const conflictInputs: ConflictAssignmentInput[] = roster.assignments.map((a) => ({
      id: a.id,
      employeeId: a.employeeId,
      employeeName: a.employee.fullName,
      workplaceId: a.workplaceId,
      workDate: dateToIso(a.workDate),
      kind: a.kind,
      shiftTemplateId: a.shiftTemplateId,
      shiftName: a.shiftName,
      startAtUtc: a.startAtUtc,
      endAtUtc: a.endAtUtc,
      crossesMidnight: a.crossesMidnight,
    }));

    const holidayInputs: ConflictHolidayInput[] = holidays.map((h) => ({
      holidayDate: dateToIso(h.holidayDate),
      workplaceId: h.workplaceId,
      name: h.name,
    }));

    const conflicts = detectRosterConflicts({
      workplaceId: roster.workplaceId,
      dates,
      assignments: conflictInputs,
      holidays: holidayInputs,
      shiftTemplates: templates,
    });

    const coverage = buildCoverageSummary({
      workplaceId: roster.workplaceId,
      dates,
      assignments: conflictInputs,
      holidays: holidayInputs,
      shiftTemplates: templates,
    });

    return {
      roster,
      dates,
      holidays,
      conflicts,
      coverage,
    };
  });
}

export async function upsertShiftAssignment(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
  input: z.infer<typeof upsertAssignmentSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "modify schedule assignments",
  );
  const data = upsertAssignmentSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const roster = await tx.roster.findUnique({ where: { id: rosterId } });
    if (!roster || roster.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Roster not found.");
    }
    assertCanAccessWorkplace(actor, roster.workplaceId, "write");

    const startIso = dateToIso(roster.startDate);
    const endIso = dateToIso(roster.endDate);
    if (data.workDate < startIso || data.workDate > endIso) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Date ${data.workDate} is outside this roster (${startIso} to ${endIso}).`,
      );
    }

    const employee = await tx.employee.findFirst({
      where: {
        id: data.employeeId,
        organizationId: actor.organizationId,
        status: "ACTIVE",
      },
      include: {
        alternateWorkplaces: {
          where: { workplaceId: roster.workplaceId, isActive: true },
          select: { id: true },
        },
      },
    });
    if (!employee) {
      throw new AppError("VALIDATION_ERROR", "Active employee not found.");
    }
    if (
      employee.primaryWorkplaceId !== roster.workplaceId &&
      employee.alternateWorkplaces.length === 0
    ) {
      throw new AppError(
        "FORBIDDEN",
        "Employee is not assigned to (or authorized at) this branch.",
      );
    }

    if (data.replaceExistingForDay) {
      await tx.shiftAssignment.deleteMany({
        where: {
          organizationId: actor.organizationId,
          rosterId: roster.id,
          employeeId: employee.id,
          workDate: isoToDate(data.workDate),
        },
      });
    }

    let payload: Prisma.ShiftAssignmentUncheckedCreateInput = {
      id: randomUUID(),
      organizationId: actor.organizationId,
      rosterId: roster.id,
      employeeId: employee.id,
      workplaceId: roster.workplaceId,
      workDate: isoToDate(data.workDate),
      kind: data.kind as AssignmentKind,
      timezone: roster.timezone,
      notes: data.notes ?? null,
    };

    if (data.kind === "SHIFT") {
      const tpl = await tx.shiftTemplate.findFirst({
        where: {
          id: data.shiftTemplateId!,
          organizationId: actor.organizationId,
          isActive: true,
        },
      });
      if (!tpl) {
        throw new AppError("VALIDATION_ERROR", "Shift type not found or inactive.");
      }

      const splitSegments = Array.isArray(tpl.splitSegments)
        ? (tpl.splitSegments as unknown as SplitSegment[])
        : null;

      const window = computeShiftWindow({
        workDate: data.workDate,
        startTime: tpl.startTime,
        endTime: tpl.endTime,
        shiftType: tpl.shiftType,
        timezone: roster.timezone,
        splitSegments,
      });

      const policyId = data.policyVersionId ?? tpl.policyVersionId ?? null;
      if (policyId) {
        const pv = await tx.policyVersion.findFirst({
          where: { id: policyId, organizationId: actor.organizationId },
          select: { id: true },
        });
        if (!pv) {
          throw new AppError("VALIDATION_ERROR", "Shift policy version not found.");
        }
      }

      payload = {
        ...payload,
        shiftTemplateId: tpl.id,
        startAtUtc: window.startAtUtc,
        endAtUtc: window.endAtUtc,
        crossesMidnight: window.crossesMidnight,
        shiftName: tpl.name,
        shiftType: tpl.shiftType,
        startTimeLocal: window.startTimeLocal,
        endTimeLocal: window.endTimeLocal,
        splitSegments:
          tpl.splitSegments === null
            ? undefined
            : (tpl.splitSegments as Prisma.InputJsonValue),
        policyVersionId: policyId,
      };
    }

    const created = await tx.shiftAssignment.create({
      data: payload,
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        shiftTemplate: {
          select: { id: true, code: true, name: true, shiftType: true, color: true },
        },
      },
    });

    if (roster.status === "PUBLISHED") {
      await tx.roster.update({
        where: { id: roster.id },
        data: { hasUnpublishedChanges: true },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "roster.assignment_added",
      entityType: "shift_assignment",
      entityId: created.id,
      metadata: {
        rosterId: roster.id,
        employeeId: created.employeeId,
        workDate: data.workDate,
        kind: created.kind,
        crossesMidnight: created.crossesMidnight,
      },
      correlationId,
    });

    return created;
  });
}

export async function removeShiftAssignment(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
  assignmentId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "remove schedule assignments",
  );
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.shiftAssignment.findFirst({
      where: {
        id: assignmentId,
        rosterId,
        organizationId: actor.organizationId,
      },
      include: { roster: true },
    });
    if (!existing) {
      throw new AppError("NOT_FOUND", "Assignment not found.");
    }
    assertCanAccessWorkplace(actor, existing.workplaceId, "write");

    await tx.shiftAssignment.delete({ where: { id: existing.id } });
    if (existing.roster.status === "PUBLISHED") {
      await tx.roster.update({
        where: { id: rosterId },
        data: { hasUnpublishedChanges: true },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "roster.assignment_removed",
      entityType: "shift_assignment",
      entityId: existing.id,
      metadata: {
        rosterId,
        employeeId: existing.employeeId,
        workDate: dateToIso(existing.workDate),
      },
      correlationId,
    });
    return { deleted: true, id: existing.id };
  });
}

export async function applyRotationToRoster(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
  input: z.infer<typeof applyRotationSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "apply a rotating pattern",
  );
  const data = applyRotationSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const roster = await tx.roster.findUnique({ where: { id: rosterId } });
    if (!roster || roster.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Roster not found.");
    }
    assertCanAccessWorkplace(actor, roster.workplaceId, "write");

    const dates = listDatesInRange(
      dateToIso(roster.startDate),
      dateToIso(roster.endDate),
    );
    const tplIds = Array.from(
      new Set(
        data.pattern
          .filter((p): p is { kind: "SHIFT"; shiftTemplateId: string } => p.kind === "SHIFT")
          .map((p) => p.shiftTemplateId),
      ),
    );
    const templates = await tx.shiftTemplate.findMany({
      where: {
        id: { in: tplIds },
        organizationId: actor.organizationId,
        isActive: true,
      },
    });
    const tplMap = new Map(templates.map((t) => [t.id, t]));
    for (const id of tplIds) {
      if (!tplMap.has(id)) {
        throw new AppError("VALIDATION_ERROR", `Shift template ${id} not found.`);
      }
    }

    const employees = await tx.employee.findMany({
      where: {
        id: { in: data.employeeIds },
        organizationId: actor.organizationId,
        status: "ACTIVE",
      },
      include: {
        alternateWorkplaces: {
          where: { workplaceId: roster.workplaceId, isActive: true },
          select: { id: true },
        },
      },
    });

    for (const emp of employees) {
      if (
        emp.primaryWorkplaceId !== roster.workplaceId &&
        emp.alternateWorkplaces.length === 0
      ) {
        throw new AppError(
          "FORBIDDEN",
          `Employee ${emp.fullName} is not assigned to this branch.`,
        );
      }
    }

    let createdCount = 0;
    for (let empIdx = 0; empIdx < employees.length; empIdx += 1) {
      const emp = employees[empIdx]!;
      if (data.replaceExisting) {
        await tx.shiftAssignment.deleteMany({
          where: {
            organizationId: actor.organizationId,
            rosterId: roster.id,
            employeeId: emp.id,
          },
        });
      }

      const expanded = expandRotationPattern({
        dates,
        pattern: data.pattern,
        offsetDays: data.staggerByEmployee ? empIdx : 0,
      });

      for (const item of expanded) {
        if (item.step.kind === "WEEKLY_OFF") {
          await tx.shiftAssignment.create({
            data: {
              id: randomUUID(),
              organizationId: actor.organizationId,
              rosterId: roster.id,
              employeeId: emp.id,
              workplaceId: roster.workplaceId,
              workDate: isoToDate(item.workDate),
              kind: "WEEKLY_OFF",
              timezone: roster.timezone,
            },
          });
          createdCount += 1;
        } else {
          const tpl = tplMap.get(item.step.shiftTemplateId)!;
          const splitSegments = Array.isArray(tpl.splitSegments)
            ? (tpl.splitSegments as unknown as SplitSegment[])
            : null;
          const window = computeShiftWindow({
            workDate: item.workDate,
            startTime: tpl.startTime,
            endTime: tpl.endTime,
            shiftType: tpl.shiftType,
            timezone: roster.timezone,
            splitSegments,
          });
          await tx.shiftAssignment.create({
            data: {
              id: randomUUID(),
              organizationId: actor.organizationId,
              rosterId: roster.id,
              employeeId: emp.id,
              workplaceId: roster.workplaceId,
              workDate: isoToDate(item.workDate),
              kind: "SHIFT",
              shiftTemplateId: tpl.id,
              timezone: roster.timezone,
              startAtUtc: window.startAtUtc,
              endAtUtc: window.endAtUtc,
              crossesMidnight: window.crossesMidnight,
              shiftName: tpl.name,
              shiftType: tpl.shiftType,
              startTimeLocal: window.startTimeLocal,
              endTimeLocal: window.endTimeLocal,
              splitSegments:
                tpl.splitSegments === null
                  ? undefined
                  : (tpl.splitSegments as Prisma.InputJsonValue),
              policyVersionId: tpl.policyVersionId,
            },
          });
          createdCount += 1;
        }
      }
    }

    if (roster.status === "PUBLISHED") {
      await tx.roster.update({
        where: { id: roster.id },
        data: { hasUnpublishedChanges: true },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "roster.rotation_applied",
      entityType: "roster",
      entityId: roster.id,
      metadata: {
        employeeCount: employees.length,
        createdCount,
        patternLength: data.pattern.length,
        staggerByEmployee: data.staggerByEmployee,
      },
      correlationId,
    });

    return { createdCount, employeeCount: employees.length };
  });
}

export async function publishRoster(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
  input: z.infer<typeof publishRosterSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "roster:write");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "publish a roster",
  );
  const data = publishRosterSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const roster = await tx.roster.findUnique({
      where: { id: rosterId },
      include: {
        assignments: {
          include: {
            employee: { select: { id: true, fullName: true } },
          },
        },
      },
    });
    if (!roster || roster.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Roster not found.");
    }
    assertCanAccessWorkplace(actor, roster.workplaceId, "write");

    const dates = listDatesInRange(
      dateToIso(roster.startDate),
      dateToIso(roster.endDate),
    );
    const [holidays, templates] = await Promise.all([
      tx.branchHoliday.findMany({
        where: {
          organizationId: actor.organizationId,
          holidayDate: { gte: roster.startDate, lte: roster.endDate },
          OR: [{ workplaceId: null }, { workplaceId: roster.workplaceId }],
        },
      }),
      tx.shiftTemplate.findMany({
        where: {
          organizationId: actor.organizationId,
          isActive: true,
          OR: [{ workplaceId: null }, { workplaceId: roster.workplaceId }],
        },
      }),
    ]);

    const conflicts = detectRosterConflicts({
      workplaceId: roster.workplaceId,
      dates,
      assignments: roster.assignments.map((a) => ({
        id: a.id,
        employeeId: a.employeeId,
        employeeName: a.employee.fullName,
        workplaceId: a.workplaceId,
        workDate: dateToIso(a.workDate),
        kind: a.kind,
        shiftTemplateId: a.shiftTemplateId,
        shiftName: a.shiftName,
        startAtUtc: a.startAtUtc,
        endAtUtc: a.endAtUtc,
        crossesMidnight: a.crossesMidnight,
      })),
      holidays: holidays.map((h) => ({
        holidayDate: dateToIso(h.holidayDate),
        workplaceId: h.workplaceId,
        name: h.name,
      })),
      shiftTemplates: templates,
    });

    const errors = conflicts.filter((c) => c.severity === "ERROR");
    if (errors.length > 0) {
      throw new AppError(
        "CONFLICT",
        errors[0]!.message,
        { conflicts: errors, allConflicts: conflicts },
      );
    }

    const warnings = conflicts.filter((c) => c.severity === "WARNING");
    if (warnings.length > 0 && !data.acknowledgeWarnings) {
      throw new AppError(
        "CONFLICT",
        "Review scheduling warnings before publishing.",
        { warnings },
      );
    }

    const sourceAction = roster.currentRevision === 0 ? "PUBLISH" : "REVISE";
    const revision = await createRosterRevisionTx(tx, {
      organizationId: actor.organizationId,
      rosterId: roster.id,
      workplaceId: roster.workplaceId,
      publishedByUserId: actor.userId,
      sourceAction,
      notes: data.notes ?? null,
      summaryExtra: {
        warningCount: warnings.length,
        errorCount: 0,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: sourceAction === "PUBLISH" ? "roster.published" : "roster.revised",
      entityType: "roster",
      entityId: roster.id,
      metadata: {
        revisionId: revision.id,
        revisionNumber: revision.revisionNumber,
        warningCount: warnings.length,
      },
      correlationId,
    });

    return { revision, warnings };
  });
}

export async function listRosterRevisionsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  rosterId: string,
) {
  if (
    !hasPermission(actor.role, "roster:read:all") &&
    !hasPermission(actor.role, "roster:read:branch")
  ) {
    throw new AppError("FORBIDDEN", "Cannot view roster revision history.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const roster = await tx.roster.findUnique({
      where: { id: rosterId },
      select: { id: true, organizationId: true, workplaceId: true },
    });
    if (!roster || roster.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Roster not found.");
    }
    assertCanAccessWorkplace(actor, roster.workplaceId, "read");

    return tx.rosterRevision.findMany({
      where: { organizationId: actor.organizationId, rosterId },
      include: {
        publishedBy: { select: { id: true, displayName: true, email: true } },
        assignments: {
          include: {
            employee: { select: { id: true, fullName: true, employeeCode: true } },
            workplace: { select: { id: true, name: true, code: true } },
          },
          orderBy: [{ workDate: "asc" }, { startAtUtc: "asc" }],
        },
      },
      orderBy: { revisionNumber: "desc" },
    });
  });
}

/* ========================================================================== */
/* Shift Swaps                                                                */
/* ========================================================================== */

export async function listSwapsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.ShiftSwapRequestWhereInput = {
      organizationId: actor.organizationId,
    };

    if (hasPermission(actor.role, "roster:read:all")) {
      // org-wide
    } else if (actor.role === "MANAGER") {
      if (!actor.workplaceId) return [];
      where.workplaceId = actor.workplaceId;
    } else {
      const me = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!me) return [];
      where.OR = [
        { requesterEmployeeId: me.id },
        { targetEmployeeId: me.id },
      ];
    }

    return tx.shiftSwapRequest.findMany({
      where,
      include: {
        workplace: { select: { id: true, name: true, code: true } },
        requesterEmployee: {
          select: { id: true, fullName: true, employeeCode: true },
        },
        targetEmployee: {
          select: { id: true, fullName: true, employeeCode: true },
        },
        requesterAssignment: {
          select: {
            id: true,
            workDate: true,
            shiftName: true,
            startTimeLocal: true,
            endTimeLocal: true,
            crossesMidnight: true,
          },
        },
        targetAssignment: {
          select: {
            id: true,
            workDate: true,
            shiftName: true,
            startTimeLocal: true,
            endTimeLocal: true,
            crossesMidnight: true,
          },
        },
        reviewedBy: { select: { id: true, displayName: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  });
}

export async function createShiftSwapRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createSwapRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "swap:request");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "request a shift swap",
  );
  const data = createSwapRequestSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [reqAsgn, tgtAsgn] = await Promise.all([
      tx.shiftAssignment.findUnique({
        where: { id: data.requesterAssignmentId },
        include: {
          roster: true,
          employee: { select: { id: true, userId: true, fullName: true } },
        },
      }),
      tx.shiftAssignment.findUnique({
        where: { id: data.targetAssignmentId },
        include: {
          roster: true,
          employee: { select: { id: true, userId: true, fullName: true } },
        },
      }),
    ]);

    if (
      !reqAsgn ||
      reqAsgn.organizationId !== actor.organizationId ||
      !tgtAsgn ||
      tgtAsgn.organizationId !== actor.organizationId
    ) {
      throw new AppError("NOT_FOUND", "One of the selected shifts was not found.");
    }
    if (reqAsgn.roster.status !== "PUBLISHED" || tgtAsgn.roster.status !== "PUBLISHED") {
      throw new AppError(
        "CONFLICT",
        "Shift swaps can only be requested on published schedules.",
      );
    }
    if (reqAsgn.employeeId === tgtAsgn.employeeId) {
      throw new AppError("VALIDATION_ERROR", "Choose another team member's shift to swap.");
    }
    if (reqAsgn.workplaceId !== tgtAsgn.workplaceId) {
      throw new AppError("VALIDATION_ERROR", "Both shifts must be at the same branch.");
    }

    // Employees may only request swaps for their own shifts.
    const isManagerOrAdmin =
      hasPermission(actor.role, "swap:review") &&
      (actor.role !== "MANAGER" || actor.workplaceId === reqAsgn.workplaceId);
    if (!isManagerOrAdmin && reqAsgn.employee.userId !== actor.userId) {
      throw new AppError("FORBIDDEN", "You can only request a swap for your own shift.");
    }

    const created = await tx.shiftSwapRequest.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: reqAsgn.workplaceId,
        requesterEmployeeId: reqAsgn.employeeId,
        requesterAssignmentId: reqAsgn.id,
        requesterWorkDate: reqAsgn.workDate,
        targetEmployeeId: tgtAsgn.employeeId,
        targetAssignmentId: tgtAsgn.id,
        targetWorkDate: tgtAsgn.workDate,
        reason: data.reason,
        status: "PENDING",
      },
    });

    await tx.notification.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        recipientUserId: tgtAsgn.employee.userId,
        employeeId: tgtAsgn.employeeId,
        type: "SWAP_REQUESTED",
        title: "New shift swap request",
        body: `${reqAsgn.employee.fullName} requested to swap their shift on ${dateToIso(reqAsgn.workDate)} with yours on ${dateToIso(tgtAsgn.workDate)}.`,
        entityType: "shift_swap_request",
        entityId: created.id,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "swap.requested",
      entityType: "shift_swap_request",
      entityId: created.id,
      metadata: {
        requesterEmployeeId: reqAsgn.employeeId,
        targetEmployeeId: tgtAsgn.employeeId,
        workplaceId: reqAsgn.workplaceId,
      },
      correlationId,
    });

    return created;
  });
}

export async function reviewShiftSwapRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  swapId: string,
  input: z.infer<typeof reviewSwapRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "swap:review");
  await requireCapability(
    prisma,
    actor.organizationId,
    "shifts",
    "review a shift swap",
  );
  const data = reviewSwapRequestSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const swap = await tx.shiftSwapRequest.findUnique({
      where: { id: swapId },
      include: {
        requesterAssignment: true,
        targetAssignment: true,
        requesterEmployee: { select: { id: true, userId: true, fullName: true } },
        targetEmployee: { select: { id: true, userId: true, fullName: true } },
      },
    });
    if (!swap || swap.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Swap request not found.");
    }
    assertCanAccessWorkplace(actor, swap.workplaceId, "write");
    if (swap.status !== "PENDING") {
      throw new AppError(
        "CONFLICT",
        `This swap request is already ${swap.status.toLowerCase()}.`,
      );
    }

    const now = new Date();
    if (data.decision === "REJECT") {
      const updated = await tx.shiftSwapRequest.update({
        where: { id: swap.id },
        data: {
          status: "REJECTED",
          reviewedByUserId: actor.userId,
          reviewedAt: now,
          decisionNote: data.decisionNote ?? null,
        },
      });

      for (const emp of [swap.requesterEmployee, swap.targetEmployee]) {
        await tx.notification.create({
          data: {
            id: randomUUID(),
            organizationId: actor.organizationId,
            recipientUserId: emp.userId,
            employeeId: emp.id,
            type: "SWAP_REJECTED",
            title: "Shift swap declined",
            body:
              data.decisionNote ??
              `The requested shift swap for ${dateToIso(swap.requesterWorkDate)} was declined.`,
            entityType: "shift_swap_request",
            entityId: swap.id,
          },
        });
      }

      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "swap.rejected",
        entityType: "shift_swap_request",
        entityId: swap.id,
        metadata: { decisionNote: data.decisionNote ?? null },
        correlationId,
      });

      return updated;
    }

    // APPROVE: swap employee ownership on both assignments atomically, validate overlaps, and append new published revision(s).
    await tx.shiftAssignment.update({
      where: { id: swap.requesterAssignmentId },
      data: { employeeId: swap.targetEmployeeId },
    });
    await tx.shiftAssignment.update({
      where: { id: swap.targetAssignmentId },
      data: { employeeId: swap.requesterEmployeeId },
    });

    const affectedRosterIds = Array.from(
      new Set([
        swap.requesterAssignment.rosterId,
        swap.targetAssignment.rosterId,
      ]),
    );

    // Ensure neither employee now has overlapping shifts or shift-on-weekly-off errors.
    for (const rid of affectedRosterIds) {
      const r = await tx.roster.findUnique({
        where: { id: rid },
        include: {
          assignments: {
            where: {
              employeeId: {
                in: [swap.requesterEmployeeId, swap.targetEmployeeId],
              },
            },
            include: { employee: { select: { fullName: true } } },
          },
        },
      });
      if (!r) continue;
      const swapConflicts = detectRosterConflicts({
        workplaceId: r.workplaceId,
        dates: listDatesInRange(dateToIso(r.startDate), dateToIso(r.endDate)),
        assignments: r.assignments.map((a) => ({
          id: a.id,
          employeeId: a.employeeId,
          employeeName: a.employee.fullName,
          workplaceId: a.workplaceId,
          workDate: dateToIso(a.workDate),
          kind: a.kind,
          shiftTemplateId: a.shiftTemplateId,
          shiftName: a.shiftName,
          startAtUtc: a.startAtUtc,
          endAtUtc: a.endAtUtc,
          crossesMidnight: a.crossesMidnight,
        })),
        holidays: [],
        shiftTemplates: [],
      }).filter((c) => c.severity === "ERROR");

      if (swapConflicts.length > 0) {
        throw new AppError("CONFLICT", swapConflicts[0]!.message, {
          conflicts: swapConflicts,
        });
      }
    }

    const updatedSwap = await tx.shiftSwapRequest.update({
      where: { id: swap.id },
      data: {
        status: "APPROVED",
        reviewedByUserId: actor.userId,
        reviewedAt: now,
        decisionNote: data.decisionNote ?? null,
      },
    });

    const revisions = [];
    for (const rid of affectedRosterIds) {
      const rev = await createRosterRevisionTx(tx, {
        organizationId: actor.organizationId,
        rosterId: rid,
        workplaceId: swap.workplaceId,
        publishedByUserId: actor.userId,
        sourceAction: "SWAP_APPROVED",
        notes: `Shift swap approved between ${swap.requesterEmployee.fullName} and ${swap.targetEmployee.fullName}.`,
        summaryExtra: { swapRequestId: swap.id },
        notifyType: "SWAP_APPROVED",
        notifyTitle: "Shift swap approved",
        notifyBody: `Your swap between ${dateToIso(swap.requesterWorkDate)} and ${dateToIso(swap.targetWorkDate)} is approved. Your schedule is updated.`,
        onlyNotifyEmployeeIds: [swap.requesterEmployeeId, swap.targetEmployeeId],
      });
      revisions.push(rev);
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "swap.approved",
      entityType: "shift_swap_request",
      entityId: swap.id,
      metadata: {
        requesterEmployeeId: swap.requesterEmployeeId,
        targetEmployeeId: swap.targetEmployeeId,
        affectedRosterIds,
        revisionNumbers: revisions.map((r) => r.revisionNumber),
      },
      correlationId,
    });

    return { swap: updatedSwap, revisions };
  });
}

/* ========================================================================== */
/* Employee Self-Service Published Schedule & Notifications                   */
/* ========================================================================== */

export async function getMyPublishedSchedule(
  prisma: PrismaClient,
  actor: ActorScope,
  params?: { from?: string; to?: string },
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      include: {
        primaryWorkplace: {
          select: { id: true, name: true, code: true, timezone: true },
        },
      },
    });

    const notifications = await tx.notification.findMany({
      where: {
        organizationId: actor.organizationId,
        recipientUserId: actor.userId,
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    });

    if (!employee) {
      return {
        employee: null,
        assignments: [],
        holidays: [],
        swapCandidates: [],
        swaps: [],
        notifications,
      };
    }

    const fromIso = params?.from && isValidIsoDate(params.from)
      ? params.from
      : addDaysIso(new Date().toISOString().slice(0, 10), -1);
    const toIso = params?.to && isValidIsoDate(params.to)
      ? params.to
      : addDaysIso(fromIso, 21);

    // Fetch ONLY published rosters and match ONLY each roster's currentRevision!
    const publishedRosters = await tx.roster.findMany({
      where: {
        organizationId: actor.organizationId,
        status: "PUBLISHED",
        currentRevision: { gt: 0 },
        endDate: { gte: isoToDate(fromIso) },
        startDate: { lte: isoToDate(toIso) },
      },
      select: { id: true, currentRevision: true, name: true },
    });

    const rosterRevPairs = publishedRosters.map((r) => ({
      rosterId: r.id,
      revisionNumber: r.currentRevision,
    }));

    const assignments =
      rosterRevPairs.length === 0
        ? []
        : await tx.shiftAssignmentRevision.findMany({
            where: {
              organizationId: actor.organizationId,
              employeeId: employee.id,
              workDate: { gte: isoToDate(fromIso), lte: isoToDate(toIso) },
              OR: rosterRevPairs,
            },
            include: {
              workplace: {
                select: { id: true, name: true, code: true, timezone: true },
              },
              roster: { select: { id: true, name: true } },
            },
            orderBy: [{ workDate: "asc" }, { startAtUtc: "asc" }],
          });

    // Colleague published shifts in the same branch so employee can initiate a swap.
    const swapCandidates =
      rosterRevPairs.length === 0
        ? []
        : await tx.shiftAssignmentRevision.findMany({
            where: {
              organizationId: actor.organizationId,
              workplaceId: employee.primaryWorkplaceId,
              employeeId: { not: employee.id },
              kind: "SHIFT",
              shiftAssignmentId: { not: null },
              workDate: { gte: isoToDate(fromIso), lte: isoToDate(toIso) },
              OR: rosterRevPairs,
            },
            include: {
              employee: { select: { id: true, fullName: true } },
            },
            orderBy: [{ workDate: "asc" }, { startAtUtc: "asc" }],
            take: 60,
          });

    const holidays = await tx.branchHoliday.findMany({
      where: {
        organizationId: actor.organizationId,
        holidayDate: { gte: isoToDate(fromIso), lte: isoToDate(toIso) },
        OR: [
          { workplaceId: null },
          { workplaceId: employee.primaryWorkplaceId },
        ],
      },
      orderBy: { holidayDate: "asc" },
    });

    const swaps = await tx.shiftSwapRequest.findMany({
      where: {
        organizationId: actor.organizationId,
        OR: [
          { requesterEmployeeId: employee.id },
          { targetEmployeeId: employee.id },
        ],
      },
      include: {
        requesterEmployee: { select: { id: true, fullName: true } },
        targetEmployee: { select: { id: true, fullName: true } },
        requesterAssignment: {
          select: { id: true, workDate: true, shiftName: true, startTimeLocal: true, endTimeLocal: true },
        },
        targetAssignment: {
          select: { id: true, workDate: true, shiftName: true, startTimeLocal: true, endTimeLocal: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    return {
      employee,
      from: fromIso,
      to: toIso,
      assignments,
      holidays,
      swapCandidates,
      swaps,
      notifications,
    };
  });
}

export async function markNotificationRead(
  prisma: PrismaClient,
  actor: ActorScope,
  notificationId: string,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.notification.findFirst({
      where: {
        id: notificationId,
        organizationId: actor.organizationId,
        recipientUserId: actor.userId,
      },
    });
    if (!existing) throw new AppError("NOT_FOUND", "Notification not found.");
    return tx.notification.update({
      where: { id: existing.id },
      data: { status: "READ", readAt: new Date() },
    });
  });
}

/* ========================================================================== */
/* Phase 5 Attendance-Facing Schedule & Policy Resolver                       */
/* ========================================================================== */

/**
 * Resolves the published shift revision, workplace, timezone, and effective
 * attendance policy for a given employee, work date (or UTC timestamp crossing
 * midnight), and optional historical `revisionNumber`.
 */
export async function resolvePublishedShiftForAttendance(
  prisma: PrismaClient,
  actor: ActorScope,
  params: {
    employeeId: string;
    date: string; // YYYY-MM-DD in branch timezone
    timestampUtc?: string | null;
    revisionNumber?: number | null;
    rosterId?: string | null;
  },
) {
  if (!isValidIsoDate(params.date)) {
    throw new AppError("VALIDATION_ERROR", "Use YYYY-MM-DD date format.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        id: params.employeeId,
        organizationId: actor.organizationId,
      },
      select: {
        id: true,
        userId: true,
        fullName: true,
        primaryWorkplaceId: true,
        departmentId: true,
      },
    });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");

    // Scope check: employee sees self; manager sees assigned branch; admin/owner sees all.
    if (
      !hasPermission(actor.role, "roster:read:all") &&
      employee.userId !== actor.userId
    ) {
      if (
        actor.role !== "MANAGER" ||
        actor.workplaceId !== employee.primaryWorkplaceId
      ) {
        throw new AppError("FORBIDDEN", "Cannot resolve schedule for this employee.");
      }
    }

    const prevDate = addDaysIso(params.date, -1);
    const ts = params.timestampUtc ? new Date(params.timestampUtc) : null;

    const candidateInclude = {
      workplace: {
        select: {
          id: true,
          code: true,
          name: true,
          timezone: true,
          geofenceRadiusMeters: true,
          latitude: true,
          longitude: true,
          permittedAttendanceMethods: true,
          allowRemoteAttendance: true,
        },
      },
      roster: { select: { id: true, name: true, currentRevision: true } },
    } as const;

    const queryCandidates = () => {
      if (params.revisionNumber && params.rosterId) {
        return tx.shiftAssignmentRevision.findMany({
          where: {
            organizationId: actor.organizationId,
            employeeId: employee.id,
            rosterId: params.rosterId,
            revisionNumber: params.revisionNumber,
            workDate: { in: [isoToDate(params.date), isoToDate(prevDate)] },
          },
          include: candidateInclude,
          orderBy: { workDate: "desc" },
        });
      }
      return tx.roster
        .findMany({
          where: {
            organizationId: actor.organizationId,
            status: "PUBLISHED",
            currentRevision: { gt: 0 },
          },
          select: { id: true, currentRevision: true },
        })
        .then((publishedRosters) => {
          if (publishedRosters.length === 0) return [];
          return tx.shiftAssignmentRevision.findMany({
            where: {
              organizationId: actor.organizationId,
              employeeId: employee.id,
              workDate: { in: [isoToDate(params.date), isoToDate(prevDate)] },
              OR: publishedRosters.map((r) => ({
                rosterId: r.id,
                revisionNumber: r.currentRevision,
              })),
            },
            include: candidateInclude,
            orderBy: { workDate: "desc" },
          });
        });
    };

    const candidates = await queryCandidates();

    // Match by timestampUtc when provided:
    // 1. Prefer a shift whose core [startAtUtc, endAtUtc] window contains timestampUtc.
    // 2. Otherwise prefer an overnight shift from prevDate in its [-2h, +4h] grace buffer
    //    (unless today's shift is already in its [-2h, +4h] buffer and closer).
    // 3. Otherwise fall back to the exact workDate assignment.
    let matched = ts
      ? candidates.find(
          (c) =>
            c.startAtUtc &&
            c.endAtUtc &&
            ts.getTime() >= c.startAtUtc.getTime() &&
            ts.getTime() <= c.endAtUtc.getTime(),
        )
      : undefined;

    if (!matched && ts) {
      matched = candidates.find((c) => {
        if (
          dateToIso(c.workDate) === prevDate &&
          c.crossesMidnight &&
          c.startAtUtc &&
          c.endAtUtc
        ) {
          const startBuf = c.startAtUtc.getTime() - 2 * 3_600_000;
          const endBuf = c.endAtUtc.getTime() + 4 * 3_600_000;
          return ts.getTime() >= startBuf && ts.getTime() <= endBuf;
        }
        return false;
      });
    }

    if (!matched) {
      matched = candidates.find((c) => dateToIso(c.workDate) === params.date);
    }

    const workDateForPolicy = matched ? dateToIso(matched.workDate) : params.date;
    const workplaceIdForPolicy = matched
      ? matched.workplaceId
      : employee.primaryWorkplaceId;

    const livePolicy = await resolvePolicySnapshotTx(tx, actor.organizationId, {
      workDate: workDateForPolicy,
      employeeId: employee.id,
      departmentId: employee.departmentId,
      workplaceId: workplaceIdForPolicy,
      policyVersionId: matched?.policyVersionId ?? null,
    });

    return {
      found: Boolean(matched),
      workDate: workDateForPolicy,
      assignmentRevision: matched
        ? {
            id: matched.id,
            rosterId: matched.rosterId,
            rosterName: matched.roster.name,
            revisionNumber: matched.revisionNumber,
            sourceAction: matched.sourceAction,
            workDate: dateToIso(matched.workDate),
            kind: matched.kind,
            shiftName: matched.shiftName,
            shiftType: matched.shiftType,
            startTimeLocal: matched.startTimeLocal,
            endTimeLocal: matched.endTimeLocal,
            startAtUtc: matched.startAtUtc,
            endAtUtc: matched.endAtUtc,
            crossesMidnight: matched.crossesMidnight,
            timezone: matched.timezone,
            policyVersionId: matched.policyVersionId,
            resolvedPolicySnapshot: matched.resolvedPolicySnapshot,
          }
        : null,
      workplace: matched?.workplace ?? null,
      timezone: matched?.timezone ?? null,
      policyReference: livePolicy.explicitPolicyRef ?? livePolicy.matchedPolicies[0] ?? null,
      resolvedPolicy: livePolicy,
    };
  });
}
