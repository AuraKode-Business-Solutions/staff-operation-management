/**
 * Phase 7 domain service: leave types, append-only balance ledger, idempotent
 * accruals, concurrency-safe request approval & exact-once cancellation reversal,
 * branch coverage calculation, Phase 6 attendance recalculation hook, and
 * unified employee self-service portal summary.
 */

import { randomUUID } from "node:crypto";
import type {
  HalfDaySession,
  LeaveLedgerEntryType,
  LeaveRequestStatus,
  Prisma,
  PrismaClient,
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
import { notifyBranchReviewersTx } from "../inbox/service";
import { publishInboxChangeDeferred as publishInboxChange } from "../../server/realtime";
import { recalculateDailyRecordTx } from "../attendance/hours-service";
import { requireCapability } from "../organizations/capabilities";
import {
  computeLeaveRequestPreview,
  evaluateBranchCoverageForDate,
  formatHalfDayLabel,
  formatLeaveDays,
  sessionsOverlap,
  summarizeLeaveBalance,
  type CountedLeaveDate,
  type CoverageWindowResult,
  type SkippedLeaveDate,
} from "./calculator";

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createLeaveTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((v) => v.toUpperCase().replace(/[^A-Z0-9_]/g, "")),
  name: z.string().trim().min(2).max(80),
  isPaid: z.boolean().default(true),
  allowHalfDay: z.boolean().default(true),
  maxCarryoverDays: z.number().min(0).max(365).default(0),
  annualGrantDays: z.number().min(0).max(365).default(0),
  monthlyAccrualDays: z.number().min(0).max(31).default(0),
  requiresApproval: z.boolean().default(true),
  color: z.string().trim().min(2).max(24).default("teal"),
});

export const updateLeaveTypeSchema = createLeaveTypeSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const grantLeaveSchema = z.object({
  employeeId: z.string().uuid(),
  leaveTypeId: z.string().uuid(),
  entryType: z.enum(["OPENING", "GRANT", "ADJUSTMENT", "CARRYOVER"]),
  days: z
    .number()
    .finite()
    .refine((v) => v !== 0 && Math.abs(v) <= 365, {
      message: "Enter a non-zero number of days between -365 and 365.",
    }),
  effectiveDate: z.string().regex(isoDateRegex).optional(),
  idempotencyKey: z.string().trim().min(3).max(120).optional(),
  note: z.string().trim().min(2).max(240),
});

export const runAccrualSchema = z.object({
  periodMonth: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM format (e.g. 2026-12)."),
  leaveTypeId: z.string().uuid().optional(),
});

export const leavePreviewSchema = z.object({
  leaveTypeId: z.string().uuid(),
  startDate: z.string().regex(isoDateRegex),
  endDate: z.string().regex(isoDateRegex),
  halfDaySession: z
    .enum(["FULL_DAY", "FIRST_HALF", "SECOND_HALF"])
    .default("FULL_DAY"),
});

export const createLeaveRequestSchema = leavePreviewSchema.extend({
  reason: z.string().trim().min(2).max(400),
});

export const reviewLeaveRequestSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT", "APPROVE_CANCEL", "REJECT_CANCEL"]),
  note: z.string().trim().max(400).optional().nullable(),
});

export const cancelLeaveRequestSchema = z.object({
  reason: z.string().trim().min(2).max(400),
});

function daysToHundredths(days: number): number {
  return Math.round(days * 100);
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function parseCountedDates(raw: unknown): CountedLeaveDate[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === "object")
    .map((item): CountedLeaveDate => {
      const obj = item as Record<string, unknown>;
      const halfDaySession: HalfDaySession =
        obj.halfDaySession === "FIRST_HALF"
          ? "FIRST_HALF"
          : obj.halfDaySession === "SECOND_HALF"
            ? "SECOND_HALF"
            : "FULL_DAY";
      return {
        date: typeof obj.date === "string" ? obj.date : "",
        halfDaySession,
        hundredths: typeof obj.hundredths === "number" ? obj.hundredths : 100,
        shiftName: typeof obj.shiftName === "string" ? obj.shiftName : null,
        crossesMidnight: Boolean(obj.crossesMidnight),
      };
    })
    .filter((c) => isoDateRegex.test(c.date));
}

function parseSkippedDates(raw: unknown): SkippedLeaveDate[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === "object")
    .map((item): SkippedLeaveDate => {
      const obj = item as Record<string, unknown>;
      const reason: "WEEKLY_OFF" | "HOLIDAY" =
        obj.reason === "HOLIDAY" ? "HOLIDAY" : "WEEKLY_OFF";
      return {
        date: typeof obj.date === "string" ? obj.date : "",
        reason,
        label: typeof obj.label === "string" ? obj.label : "",
      };
    })
    .filter((s) => isoDateRegex.test(s.date));
}

async function lockEmployeeLeaveTypeTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  leaveTypeId: string,
) {
  const key = `leave:${organizationId}:${employeeId}:${leaveTypeId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * Recalculates any existing Phase 6 attendance daily records on the given
 * leave request's counted dates (called after APPROVE or CANCEL).
 */
async function recalculateAffectedSessionsTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  countedDates: CountedLeaveDate[],
) {
  if (countedDates.length === 0) return;
  const dateObjs = countedDates.map((c) => parseIsoDate(c.date));
  const sessions = await tx.attendanceSession.findMany({
    where: {
      organizationId,
      employeeId,
      workDate: { in: dateObjs },
    },
    select: { id: true },
  });
  for (const s of sessions) {
    await recalculateDailyRecordTx(tx, organizationId, s.id);
  }
}

async function getEmployeeBalanceForTypeTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  leaveTypeId: string,
) {
  const [entries, pendingAgg] = await Promise.all([
    tx.leaveLedgerEntry.findMany({
      where: { organizationId, employeeId, leaveTypeId },
      select: { entryType: true, deltaHundredths: true },
    }),
    tx.leaveRequest.aggregate({
      where: {
        organizationId,
        employeeId,
        leaveTypeId,
        status: "PENDING",
      },
      _sum: { totalHundredths: true },
    }),
  ]);
  return summarizeLeaveBalance(
    leaveTypeId,
    entries,
    pendingAgg._sum.totalHundredths ?? 0,
  );
}

/**
 * Resolves the latest published shift revision per workDate for an employee.
 */
async function getLatestPublishedShiftsByDateTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  startIso: string,
  endIso: string,
) {
  const rows = await tx.shiftAssignmentRevision.findMany({
    where: {
      organizationId,
      employeeId,
      workDate: {
        gte: parseIsoDate(startIso),
        lte: parseIsoDate(endIso),
      },
    },
    include: {
      workplace: { select: { id: true, name: true, code: true } },
    },
    orderBy: [{ workDate: "asc" }, { publishedAt: "desc" }, { revisionNumber: "desc" }],
  });

  const byDate = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const iso = toIsoDate(r.workDate);
    if (!byDate.has(iso)) {
      byDate.set(iso, r);
    }
  }
  return byDate;
}

async function buildPreviewTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  workplaceId: string,
  input: z.infer<typeof leavePreviewSchema>,
) {
  const leaveType = await tx.leaveType.findUnique({
    where: {
      organizationId_id: {
        organizationId,
        id: input.leaveTypeId,
      },
    },
  });
  if (!leaveType || !leaveType.isActive) {
    throw new AppError("NOT_FOUND", "Leave type not found or inactive.");
  }

  const [publishedByDate, holidays, existingReqs, balance] = await Promise.all([
    getLatestPublishedShiftsByDateTx(
      tx,
      organizationId,
      employeeId,
      input.startDate,
      input.endDate,
    ),
    tx.branchHoliday.findMany({
      where: {
        organizationId,
        holidayDate: {
          gte: parseIsoDate(input.startDate),
          lte: parseIsoDate(input.endDate),
        },
        OR: [{ workplaceId: null }, { workplaceId }],
      },
      orderBy: { holidayDate: "asc" },
    }),
    tx.leaveRequest.findMany({
      where: {
        organizationId,
        employeeId,
        status: { in: ["PENDING", "APPROVED", "CANCEL_REQUESTED"] },
        startDate: { lte: parseIsoDate(input.endDate) },
        endDate: { gte: parseIsoDate(input.startDate) },
      },
      select: {
        id: true,
        status: true,
        halfDaySession: true,
        countedDates: true,
      },
    }),
    getEmployeeBalanceForTypeTx(
      tx,
      organizationId,
      employeeId,
      leaveType.id,
    ),
  ]);

  const weeklyOffDates = new Set<string>();
  const shiftsByDate = new Map<
    string,
    { shiftName: string | null; crossesMidnight: boolean }
  >();
  for (const [iso, rev] of publishedByDate.entries()) {
    if (rev.kind === "WEEKLY_OFF" || rev.kind === "HOLIDAY") {
      weeklyOffDates.add(iso);
    } else {
      shiftsByDate.set(iso, {
        shiftName: rev.shiftName,
        crossesMidnight: rev.crossesMidnight,
      });
    }
  }

  const holidaysByDate = new Map<string, string>();
  for (const h of holidays) {
    holidaysByDate.set(toIsoDate(h.holidayDate), h.name);
  }

  const preview = computeLeaveRequestPreview({
    startDate: input.startDate,
    endDate: input.endDate,
    halfDaySession: input.halfDaySession,
    allowHalfDay: leaveType.allowHalfDay,
    weeklyOffDates,
    holidaysByDate,
    shiftsByDate,
    existingRequests: existingReqs.map((r) => ({
      id: r.id,
      status: r.status,
      halfDaySession: r.halfDaySession,
      countedDates: parseCountedDates(r.countedDates).map((c) => ({
        date: c.date,
        halfDaySession: c.halfDaySession,
      })),
    })),
    availableHundredths: balance.availableHundredths,
    pendingHundredths: balance.pendingHundredths,
    isPaid: leaveType.isPaid,
  });

  return {
    leaveType: {
      id: leaveType.id,
      code: leaveType.code,
      name: leaveType.name,
      isPaid: leaveType.isPaid,
      allowHalfDay: leaveType.allowHalfDay,
    },
    balance,
    preview,
  };
}

export async function listLeaveTypes(prisma: PrismaClient, actor: ActorScope) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    return tx.leaveType.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ isActive: "desc" }, { isPaid: "desc" }, { name: "asc" }],
    });
  });
}

export async function createLeaveType(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createLeaveTypeSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:config");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "create a leave type",
  );
  const data = createLeaveTypeSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.leaveType.findUnique({
      where: {
        organizationId_code: {
          organizationId: actor.organizationId,
          code: data.code,
        },
      },
    });
    if (existing) {
      throw new AppError(
        "CONFLICT",
        `A leave type with code "${data.code}" already exists.`,
      );
    }

    const created = await tx.leaveType.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        code: data.code,
        name: data.name,
        isPaid: data.isPaid,
        allowHalfDay: data.allowHalfDay,
        maxCarryoverHundredths: daysToHundredths(data.maxCarryoverDays),
        annualGrantHundredths: daysToHundredths(data.annualGrantDays),
        monthlyAccrualHundredths: daysToHundredths(data.monthlyAccrualDays),
        requiresApproval: data.requiresApproval,
        color: data.color,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.type_created",
      entityType: "leave_type",
      entityId: created.id,
      metadata: { code: created.code, name: created.name, isPaid: created.isPaid },
      correlationId,
    });

    return created;
  });
}

export async function updateLeaveType(
  prisma: PrismaClient,
  actor: ActorScope,
  leaveTypeId: string,
  input: z.infer<typeof updateLeaveTypeSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:config");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "update a leave type",
  );
  const data = updateLeaveTypeSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.leaveType.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: leaveTypeId,
        },
      },
    });
    if (!existing) throw new AppError("NOT_FOUND", "Leave type not found.");

    const updated = await tx.leaveType.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.isPaid !== undefined ? { isPaid: data.isPaid } : {}),
        ...(data.allowHalfDay !== undefined
          ? { allowHalfDay: data.allowHalfDay }
          : {}),
        ...(data.maxCarryoverDays !== undefined
          ? { maxCarryoverHundredths: daysToHundredths(data.maxCarryoverDays) }
          : {}),
        ...(data.annualGrantDays !== undefined
          ? { annualGrantHundredths: daysToHundredths(data.annualGrantDays) }
          : {}),
        ...(data.monthlyAccrualDays !== undefined
          ? {
              monthlyAccrualHundredths: daysToHundredths(
                data.monthlyAccrualDays,
              ),
            }
          : {}),
        ...(data.requiresApproval !== undefined
          ? { requiresApproval: data.requiresApproval }
          : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.type_updated",
      entityType: "leave_type",
      entityId: updated.id,
      metadata: { code: updated.code, isActive: updated.isActive },
      correlationId,
    });

    return updated;
  });
}

export async function grantOrAdjustLeaveBalance(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof grantLeaveSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:config");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "grant or adjust leave balance",
  );
  const data = grantLeaveSchema.parse(input);
  const deltaHundredths = daysToHundredths(data.days);
  if (data.entryType !== "ADJUSTMENT" && deltaHundredths <= 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Opening, grant, and carryover entries must be positive days.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [employee, leaveType] = await Promise.all([
      tx.employee.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.employeeId,
          },
        },
        select: { id: true, fullName: true },
      }),
      tx.leaveType.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.leaveTypeId,
          },
        },
        select: { id: true, name: true, code: true },
      }),
    ]);
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
    if (!leaveType) throw new AppError("NOT_FOUND", "Leave type not found.");

    await lockEmployeeLeaveTypeTx(
      tx,
      actor.organizationId,
      employee.id,
      leaveType.id,
    );

    const idempotencyKey = data.idempotencyKey ?? `${data.entryType.toLowerCase()}:${randomUUID()}`;
    const existing = await tx.leaveLedgerEntry.findUnique({
      where: {
        organizationId_employeeId_leaveTypeId_idempotencyKey: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          leaveTypeId: leaveType.id,
          idempotencyKey,
        },
      },
    });
    if (existing) {
      return { deduplicated: true, entry: existing };
    }

    const effectiveDate = data.effectiveDate
      ? parseIsoDate(data.effectiveDate)
      : parseIsoDate(new Date().toISOString().slice(0, 10));

    const entry = await tx.leaveLedgerEntry.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        entryType: data.entryType as LeaveLedgerEntryType,
        deltaHundredths,
        effectiveDate,
        idempotencyKey,
        note: data.note,
        actorUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.balance_adjusted",
      entityType: "leave_ledger_entry",
      entityId: entry.id,
      metadata: {
        employeeId: employee.id,
        leaveTypeCode: leaveType.code,
        entryType: data.entryType,
        deltaHundredths,
      },
      correlationId,
    });

    return { deduplicated: false, entry };
  });
}

/**
 * Idempotent monthly accrual runner. Safe to call repeatedly for the same
 * `YYYY-MM` period — unique idempotency key `accrual:YYYY-MM` prevents duplicates.
 */
export async function runMonthlyAccrual(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof runAccrualSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:config");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "run monthly leave accrual",
  );
  const data = runAccrualSchema.parse(input);
  const effectiveDate = parseIsoDate(`${data.periodMonth}-01`);
  const idempotencyKey = `accrual:${data.periodMonth}`;

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [leaveTypes, employees] = await Promise.all([
      tx.leaveType.findMany({
        where: {
          organizationId: actor.organizationId,
          isActive: true,
          monthlyAccrualHundredths: { gt: 0 },
          ...(data.leaveTypeId ? { id: data.leaveTypeId } : {}),
        },
      }),
      tx.employee.findMany({
        where: { organizationId: actor.organizationId, status: "ACTIVE" },
        select: { id: true },
      }),
    ]);

    let createdCount = 0;
    let skippedCount = 0;

    for (const lt of leaveTypes) {
      for (const emp of employees) {
        await lockEmployeeLeaveTypeTx(
          tx,
          actor.organizationId,
          emp.id,
          lt.id,
        );
        const existing = await tx.leaveLedgerEntry.findUnique({
          where: {
            organizationId_employeeId_leaveTypeId_idempotencyKey: {
              organizationId: actor.organizationId,
              employeeId: emp.id,
              leaveTypeId: lt.id,
              idempotencyKey,
            },
          },
          select: { id: true },
        });
        if (existing) {
          skippedCount += 1;
          continue;
        }
        await tx.leaveLedgerEntry.create({
          data: {
            id: randomUUID(),
            organizationId: actor.organizationId,
            employeeId: emp.id,
            leaveTypeId: lt.id,
            entryType: "ACCRUAL",
            deltaHundredths: lt.monthlyAccrualHundredths,
            effectiveDate,
            idempotencyKey,
            note: `Monthly accrual for ${data.periodMonth} (${formatLeaveDays(lt.monthlyAccrualHundredths)})`,
            actorUserId: actor.userId,
          },
        });
        createdCount += 1;
      }
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.monthly_accrual_run",
      entityType: "organization",
      entityId: actor.organizationId,
      metadata: {
        periodMonth: data.periodMonth,
        createdCount,
        skippedCount,
      },
      correlationId,
    });

    return {
      periodMonth: data.periodMonth,
      createdCount,
      skippedCount,
    };
  });
}

export async function listLeaveBalancesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  params?: { scope?: "self" | "team"; employeeId?: string },
) {
  const scope = params?.scope ?? "self";
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const leaveTypes = await tx.leaveType.findMany({
      where: { organizationId: actor.organizationId, isActive: true },
      orderBy: [{ isPaid: "desc" }, { name: "asc" }],
    });

    let employees: Array<{
      id: string;
      fullName: string;
      employeeCode: string;
      primaryWorkplaceId: string;
      primaryWorkplace: { name: string };
    }>;

    if (scope === "team") {
      if (
        !hasPermission(actor.role, "leave:read:all") &&
        !hasPermission(actor.role, "leave:read:branch")
      ) {
        throw new AppError("FORBIDDEN", "Cannot view team leave balances.");
      }
      const empWhere: Prisma.EmployeeWhereInput = {
        organizationId: actor.organizationId,
        status: "ACTIVE",
        ...(params?.employeeId ? { id: params.employeeId } : {}),
      };
      if (actor.role === "MANAGER") {
        if (!actor.workplaceId) return { leaveTypes, balances: [], ledger: [] };
        empWhere.primaryWorkplaceId = actor.workplaceId;
      }
      employees = await tx.employee.findMany({
        where: empWhere,
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          primaryWorkplaceId: true,
          primaryWorkplace: { select: { name: true } },
        },
        orderBy: { fullName: "asc" },
      });
    } else {
      const selfEmp = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          primaryWorkplaceId: true,
          primaryWorkplace: { select: { name: true } },
        },
      });
      employees = selfEmp ? [selfEmp] : [];
    }

    const empIds = employees.map((e) => e.id);
    if (empIds.length === 0) {
      return { leaveTypes, balances: [], ledger: [] };
    }

    const [entries, pendingRequests] = await Promise.all([
      tx.leaveLedgerEntry.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: { in: empIds },
        },
        include: {
          leaveType: { select: { id: true, code: true, name: true, isPaid: true } },
          employee: { select: { id: true, fullName: true } },
          actor: { select: { displayName: true } },
        },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
        take: 120,
      }),
      tx.leaveRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: { in: empIds },
          status: "PENDING",
        },
        select: {
          employeeId: true,
          leaveTypeId: true,
          totalHundredths: true,
        },
      }),
    ]);

    const balances = employees.flatMap((emp) =>
      leaveTypes.map((lt) => {
        const empEntries = entries.filter(
          (e) => e.employeeId === emp.id && e.leaveTypeId === lt.id,
        );
        const pendingSum = pendingRequests
          .filter((r) => r.employeeId === emp.id && r.leaveTypeId === lt.id)
          .reduce((s, r) => s + r.totalHundredths, 0);
        const summary = summarizeLeaveBalance(lt.id, empEntries, pendingSum);
        return {
          employeeId: emp.id,
          employeeName: emp.fullName,
          employeeCode: emp.employeeCode,
          workplaceId: emp.primaryWorkplaceId,
          workplaceName: emp.primaryWorkplace.name,
          leaveTypeCode: lt.code,
          leaveTypeName: lt.name,
          isPaid: lt.isPaid,
          allowHalfDay: lt.allowHalfDay,
          color: lt.color,
          ...summary,
        };
      }),
    );

    return {
      leaveTypes,
      balances,
      ledger: entries.map((e) => ({
        id: e.id,
        employeeId: e.employeeId,
        employeeName: e.employee.fullName,
        leaveTypeId: e.leaveTypeId,
        leaveTypeCode: e.leaveType.code,
        leaveTypeName: e.leaveType.name,
        isPaid: e.leaveType.isPaid,
        entryType: e.entryType,
        deltaHundredths: e.deltaHundredths,
        effectiveDate: toIsoDate(e.effectiveDate),
        note: e.note,
        actorName: e.actor?.displayName ?? "System",
        leaveRequestId: e.leaveRequestId,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  });
}

export async function previewLeaveRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof leavePreviewSchema>,
) {
  assertPermission(actor.role, "leave:request:self");
  const data = leavePreviewSchema.parse(input);
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
      },
      select: { id: true, primaryWorkplaceId: true },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your account is not linked to an active staff profile.",
      );
    }
    return buildPreviewTx(
      tx,
      actor.organizationId,
      employee.id,
      employee.primaryWorkplaceId,
      data,
    );
  });
}

export async function createLeaveRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createLeaveRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:request:self");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "submit a leave request",
  );
  const data = createLeaveRequestSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
      },
      select: { id: true, fullName: true, primaryWorkplaceId: true },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your account is not linked to an active staff profile.",
      );
    }

    await lockEmployeeLeaveTypeTx(
      tx,
      actor.organizationId,
      employee.id,
      data.leaveTypeId,
    );

    const { leaveType, preview } = await buildPreviewTx(
      tx,
      actor.organizationId,
      employee.id,
      employee.primaryWorkplaceId,
      data,
    );

    if (!preview.valid) {
      throw new AppError(
        "VALIDATION_ERROR",
        preview.errors.join(" "),
        { errors: preview.errors },
      );
    }

    const request = await tx.leaveRequest.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: employee.id,
        workplaceId: employee.primaryWorkplaceId,
        leaveTypeId: leaveType.id,
        startDate: parseIsoDate(data.startDate),
        endDate: parseIsoDate(data.endDate),
        halfDaySession: data.halfDaySession as HalfDaySession,
        totalHundredths: preview.totalHundredths,
        countedDates: preview.countedDates as unknown as Prisma.InputJsonValue,
        skippedDates: preview.skippedDates as unknown as Prisma.InputJsonValue,
        reason: data.reason,
        status: "PENDING",
      },
    });

    // Notify managers of that branch + org owners/admins (deduplicated per user)
    await notifyBranchReviewersTx(tx, {
      organizationId: actor.organizationId,
      workplaceId: employee.primaryWorkplaceId,
      employeeId: employee.id,
      excludeUserId: actor.userId,
      type: "LEAVE_REQUESTED",
      title: `Leave request from ${employee.fullName}`,
      body: `${leaveType.name} (${formatLeaveDays(preview.totalHundredths)}, ${formatHalfDayLabel(data.halfDaySession)}) starting ${data.startDate}.`,
      entityType: "leave_request",
      entityId: request.id,
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: employee.primaryWorkplaceId,
      entityType: "leave_request",
      entityId: request.id,
      action: "created",
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.request_created",
      entityType: "leave_request",
      entityId: request.id,
      metadata: {
        employeeId: employee.id,
        leaveTypeCode: leaveType.code,
        totalHundredths: preview.totalHundredths,
        startDate: data.startDate,
        endDate: data.endDate,
        halfDaySession: data.halfDaySession,
      },
      correlationId,
    });

    return { request, preview };
  });
}

export async function withdrawLeaveRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  requestId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:request:self");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "withdraw a leave request",
  );

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const req = await tx.leaveRequest.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: requestId,
        },
      },
      include: { employee: { select: { userId: true } } },
    });
    if (!req) throw new AppError("NOT_FOUND", "Leave request not found.");
    if (req.employee.userId !== actor.userId) {
      throw new AppError("FORBIDDEN", "You can only withdraw your own request.");
    }
    if (req.status !== "PENDING") {
      throw new AppError(
        "CONFLICT",
        "Only pending requests can be withdrawn directly.",
      );
    }

    const updated = await tx.leaveRequest.update({
      where: { id: req.id },
      data: { status: "WITHDRAWN" },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.request_withdrawn",
      entityType: "leave_request",
      entityId: req.id,
      metadata: { employeeId: req.employeeId },
      correlationId,
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: req.workplaceId,
      entityType: "leave_request",
      entityId: req.id,
      action: "withdrawn",
    });

    return updated;
  });
}

export async function requestCancelLeave(
  prisma: PrismaClient,
  actor: ActorScope,
  requestId: string,
  reason: string,
  correlationId?: string,
) {
  const parsed = cancelLeaveRequestSchema.parse({ reason });
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "cancel an approved leave request",
  );

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const req = await tx.leaveRequest.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: requestId,
        },
      },
      include: {
        employee: { select: { id: true, userId: true, fullName: true } },
        leaveType: { select: { id: true, name: true, code: true } },
      },
    });
    if (!req) throw new AppError("NOT_FOUND", "Leave request not found.");

    const isSelf = req.employee.userId === actor.userId;
    const isReviewer =
      hasPermission(actor.role, "leave:review") &&
      (actor.role !== "MANAGER" || actor.workplaceId === req.workplaceId);

    if (!isSelf && !isReviewer) {
      throw new AppError(
        "FORBIDDEN",
        "You do not have permission to cancel this leave request.",
      );
    }

    if (req.status === "CANCELLED") {
      throw new AppError("CONFLICT", "This leave request is already cancelled.");
    }
    if (req.status !== "APPROVED" && req.status !== "CANCEL_REQUESTED") {
      throw new AppError(
        "CONFLICT",
        "Only approved leave requests can be cancelled.",
      );
    }

    // If an authorized reviewer cancels directly, cancel & reverse balance atomically.
    if (isReviewer) {
      return performCancelReversalTx(tx, actor, req, parsed.reason, correlationId);
    }

    // Employee requests cancellation for manager approval.
    const updated = await tx.leaveRequest.update({
      where: { id: req.id },
      data: {
        status: "CANCEL_REQUESTED",
        cancelReason: parsed.reason,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.cancel_requested",
      entityType: "leave_request",
      entityId: req.id,
      metadata: { reason: parsed.reason },
      correlationId,
    });

    await notifyBranchReviewersTx(tx, {
      organizationId: actor.organizationId,
      workplaceId: req.workplaceId,
      employeeId: req.employeeId,
      excludeUserId: actor.userId,
      type: "LEAVE_CANCEL_REQUESTED",
      title: `Cancellation requested by ${req.employee.fullName}`,
      body: `${req.leaveType.name} cancellation requested. Reason: ${parsed.reason}`,
      entityType: "leave_request",
      entityId: req.id,
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: req.workplaceId,
      entityType: "leave_request",
      entityId: req.id,
      action: "cancel_requested",
    });

    return updated;
  });
}

async function performCancelReversalTx(
  tx: Prisma.TransactionClient,
  actor: ActorScope,
  req: {
    id: string;
    organizationId: string;
    employeeId: string;
    workplaceId: string;
    leaveTypeId: string;
    totalHundredths: number;
    countedDates: Prisma.JsonValue;
    employee: { userId: string | null; fullName: string };
    leaveType: { name: string; code: string };
  },
  reason: string,
  correlationId?: string,
) {
  await lockEmployeeLeaveTypeTx(
    tx,
    actor.organizationId,
    req.employeeId,
    req.leaveTypeId,
  );

  // Exact-once reversal check (also protected by unique DB index)
  const reversalKey = `reversal:${req.id}`;
  const approveEntry = await tx.leaveLedgerEntry.findUnique({
    where: {
      organizationId_employeeId_leaveTypeId_idempotencyKey: {
        organizationId: actor.organizationId,
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        idempotencyKey: `approve:${req.id}`,
      },
    },
    select: { id: true, deltaHundredths: true },
  });

  const existingReversal = await tx.leaveLedgerEntry.findUnique({
    where: {
      organizationId_employeeId_leaveTypeId_idempotencyKey: {
        organizationId: actor.organizationId,
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        idempotencyKey: reversalKey,
      },
    },
    select: { id: true },
  });

  if (approveEntry && !existingReversal) {
    await tx.leaveLedgerEntry.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        entryType: "REVERSAL",
        deltaHundredths: Math.abs(approveEntry.deltaHundredths),
        effectiveDate: parseIsoDate(new Date().toISOString().slice(0, 10)),
        leaveRequestId: req.id,
        idempotencyKey: reversalKey,
        note: `Reversed cancelled ${req.leaveType.name}: ${reason}`,
        actorUserId: actor.userId,
      },
    });
  }

  const now = new Date();
  const updated = await tx.leaveRequest.update({
    where: { id: req.id },
    data: {
      status: "CANCELLED",
      cancelReason: reason,
      cancelledAt: now,
      reviewedByUserId: actor.userId,
      reviewedAt: now,
      decisionNote: reason,
    },
  });

  // Recompute any existing Phase 6 daily attendance records on those dates
  await recalculateAffectedSessionsTx(
    tx,
    actor.organizationId,
    req.employeeId,
    parseCountedDates(req.countedDates),
  );

  if (req.employee.userId) {
    await tx.notification.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        recipientUserId: req.employee.userId,
        employeeId: req.employeeId,
        type: "LEAVE_CANCELLED",
        title: `${req.leaveType.name} cancelled`,
        body: `${formatLeaveDays(req.totalHundredths)} restored to your balance. Reason: ${reason}`,
        entityType: "leave_request",
        entityId: req.id,
      },
    });
  }

  await recordAuditEventTx(tx, {
    organizationId: actor.organizationId,
    actorType: "USER",
    actorId: actor.userId,
    action: "leave.request_cancelled",
    entityType: "leave_request",
    entityId: req.id,
    metadata: {
      employeeId: req.employeeId,
      leaveTypeCode: req.leaveType.code,
      restoredHundredths: approveEntry ? Math.abs(approveEntry.deltaHundredths) : 0,
      reason,
    },
    correlationId,
  });

  publishInboxChange({
    organizationId: actor.organizationId,
    workplaceId: req.workplaceId,
    entityType: "leave_request",
    entityId: req.id,
    action: "cancelled",
  });

  return updated;
}

/**
 * Concurrency-safe manager review (approve, decline, approve cancel, decline cancel).
 */
export async function reviewLeaveRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  requestId: string,
  input: z.infer<typeof reviewLeaveRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "leave:review");
  await requireCapability(
    prisma,
    actor.organizationId,
    "leave",
    "review a leave request",
  );
  const data = reviewLeaveRequestSchema.parse(input);
  const note = data.note?.trim() || (data.decision === "APPROVE" ? "Approved" : "Reviewed");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const req = await tx.leaveRequest.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: requestId,
        },
      },
      include: {
        employee: { select: { id: true, userId: true, fullName: true } },
        leaveType: {
          select: { id: true, name: true, code: true, isPaid: true },
        },
      },
    });
    if (!req) throw new AppError("NOT_FOUND", "Leave request not found.");

    if (actor.role === "MANAGER" && req.workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only review leave requests for staff in your assigned branch.",
      );
    }

    if (data.decision === "APPROVE_CANCEL") {
      if (req.status !== "CANCEL_REQUESTED" && req.status !== "APPROVED") {
        throw new AppError(
          "CONFLICT",
          "Only approved or cancellation-requested leave can be cancelled.",
        );
      }
      return performCancelReversalTx(tx, actor, req, note, correlationId);
    }

    if (data.decision === "REJECT_CANCEL") {
      if (req.status !== "CANCEL_REQUESTED") {
        throw new AppError(
          "CONFLICT",
          "This request does not have a pending cancellation request.",
        );
      }
      const updated = await tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: "APPROVED",
          decisionNote: note,
          reviewedByUserId: actor.userId,
          reviewedAt: new Date(),
        },
      });
      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "leave.cancel_rejected",
        entityType: "leave_request",
        entityId: req.id,
        metadata: { note },
        correlationId,
      });
      publishInboxChange({
        organizationId: actor.organizationId,
        workplaceId: req.workplaceId,
        entityType: "leave_request",
        entityId: req.id,
        action: "updated",
      });
      return updated;
    }

    if (data.decision === "REJECT") {
      if (req.status !== "PENDING") {
        throw new AppError("CONFLICT", "Only pending requests can be declined.");
      }
      const updated = await tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: "REJECTED",
          reviewedByUserId: actor.userId,
          reviewedAt: new Date(),
          decisionNote: note,
        },
      });
      if (req.employee.userId) {
        await tx.notification.create({
          data: {
            id: randomUUID(),
            organizationId: actor.organizationId,
            recipientUserId: req.employee.userId,
            employeeId: req.employeeId,
            type: "LEAVE_REJECTED",
            title: `${req.leaveType.name} declined`,
            body: `Your request starting ${toIsoDate(req.startDate)} was declined. Note: ${note}`,
            entityType: "leave_request",
            entityId: req.id,
          },
        });
      }
      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "leave.request_rejected",
        entityType: "leave_request",
        entityId: req.id,
        metadata: { employeeId: req.employeeId, note },
        correlationId,
      });
      publishInboxChange({
        organizationId: actor.organizationId,
        workplaceId: req.workplaceId,
        entityType: "leave_request",
        entityId: req.id,
        action: "rejected",
      });
      return updated;
    }

    // APPROVE — strictly serialized by employee+leaveType advisory lock
    await lockEmployeeLeaveTypeTx(
      tx,
      actor.organizationId,
      req.employeeId,
      req.leaveTypeId,
    );

    const freshReq = await tx.leaveRequest.findUnique({
      where: { id: req.id },
      select: { status: true },
    });
    if (!freshReq || freshReq.status !== "PENDING") {
      throw new AppError(
        "CONFLICT",
        "This leave request has already been reviewed.",
      );
    }

    const countedDates = parseCountedDates(req.countedDates);

    // Re-check overlap against any concurrently approved request
    const otherApproved = await tx.leaveRequest.findMany({
      where: {
        organizationId: actor.organizationId,
        employeeId: req.employeeId,
        status: "APPROVED",
        id: { not: req.id },
        startDate: { lte: req.endDate },
        endDate: { gte: req.startDate },
      },
      select: { id: true, countedDates: true },
    });
    for (const other of otherApproved) {
      const otherCounted = parseCountedDates(other.countedDates);
      const hit = countedDates.some((c) =>
        otherCounted.some(
          (o) =>
            o.date === c.date &&
            sessionsOverlap(o.halfDaySession, c.halfDaySession),
        ),
      );
      if (hit) {
        throw new AppError(
          "CONFLICT",
          "Cannot approve: this employee already has overlapping approved leave on one or more dates.",
        );
      }
    }

    // Re-verify sufficient balance INSIDE the lock for paid leave
    const balance = await getEmployeeBalanceForTypeTx(
      tx,
      actor.organizationId,
      req.employeeId,
      req.leaveTypeId,
    );
    if (req.leaveType.isPaid && balance.availableHundredths < req.totalHundredths) {
      throw new AppError(
        "CONFLICT",
        `Insufficient ${req.leaveType.name} balance: ${formatLeaveDays(balance.availableHundredths)} available, ${formatLeaveDays(req.totalHundredths)} needed.`,
      );
    }

    // Spend balance atomically via append-only ledger entry
    const approveKey = `approve:${req.id}`;
    await tx.leaveLedgerEntry.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        entryType: "LEAVE_APPROVED",
        deltaHundredths: -req.totalHundredths,
        effectiveDate: req.startDate,
        leaveRequestId: req.id,
        idempotencyKey: approveKey,
        note: `Approved ${req.leaveType.name} (${formatHalfDayLabel(req.halfDaySession)}) starting ${toIsoDate(req.startDate)}`,
        actorUserId: actor.userId,
      },
    });

    const updated = await tx.leaveRequest.update({
      where: { id: req.id },
      data: {
        status: "APPROVED",
        reviewedByUserId: actor.userId,
        reviewedAt: new Date(),
        decisionNote: note,
      },
    });

    // Recompute any existing Phase 6 daily attendance records on those dates
    await recalculateAffectedSessionsTx(
      tx,
      actor.organizationId,
      req.employeeId,
      countedDates,
    );

    if (req.employee.userId) {
      await tx.notification.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          recipientUserId: req.employee.userId,
          employeeId: req.employeeId,
          type: "LEAVE_APPROVED",
          title: `${req.leaveType.name} approved`,
          body: `${formatLeaveDays(req.totalHundredths)} approved starting ${toIsoDate(req.startDate)}.`,
          entityType: "leave_request",
          entityId: req.id,
        },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "leave.request_approved",
      entityType: "leave_request",
      entityId: req.id,
      metadata: {
        employeeId: req.employeeId,
        leaveTypeCode: req.leaveType.code,
        deductedHundredths: req.totalHundredths,
        note,
      },
      correlationId,
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: req.workplaceId,
      entityType: "leave_request",
      entityId: req.id,
      action: "approved",
    });

    return updated;
  });
}

export async function listLeaveRequestsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  params?: { scope?: "self" | "team"; status?: LeaveRequestStatus },
) {
  const scope = params?.scope ?? "self";
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.LeaveRequestWhereInput = {
      organizationId: actor.organizationId,
      ...(params?.status ? { status: params.status } : {}),
    };

    if (scope === "team") {
      if (
        !hasPermission(actor.role, "leave:read:all") &&
        !hasPermission(actor.role, "leave:read:branch")
      ) {
        throw new AppError("FORBIDDEN", "Cannot view team leave requests.");
      }
      if (actor.role === "MANAGER") {
        if (!actor.workplaceId) return [];
        where.workplaceId = actor.workplaceId;
      }
    } else {
      const emp = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!emp) return [];
      where.employeeId = emp.id;
    }

    const requests = await tx.leaveRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            jobTitle: true,
          },
        },
        workplace: { select: { id: true, code: true, name: true } },
        leaveType: {
          select: { id: true, code: true, name: true, isPaid: true, color: true },
        },
        reviewedBy: { select: { displayName: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 80,
    });

    // Attach remaining balance + branch coverage for team review view
    const results = [];
    for (const r of requests) {
      const counted = parseCountedDates(r.countedDates);
      const skipped = parseSkippedDates(r.skippedDates);
      let balanceAvailableHundredths: number | null = null;
      let coverage: CoverageWindowResult[] = [];

      if (scope === "team") {
        const bal = await getEmployeeBalanceForTypeTx(
          tx,
          actor.organizationId,
          r.employeeId,
          r.leaveTypeId,
        );
        balanceAvailableHundredths = bal.availableHundredths;

        if (counted.length > 0) {
          const dateObjs = counted.map((c) => parseIsoDate(c.date));
          const [branchRevs, branchLeaves] = await Promise.all([
            tx.shiftAssignmentRevision.findMany({
              where: {
                organizationId: actor.organizationId,
                workplaceId: r.workplaceId,
                workDate: { in: dateObjs },
              },
              include: {
                employee: { select: { id: true, fullName: true } },
                shiftTemplate: { select: { minimumHeadcount: true } },
              },
              orderBy: [{ publishedAt: "desc" }, { revisionNumber: "desc" }],
            }),
            tx.leaveRequest.findMany({
              where: {
                organizationId: actor.organizationId,
                workplaceId: r.workplaceId,
                status: { in: ["APPROVED", "CANCEL_REQUESTED"] },
                id: { not: r.id },
                startDate: { lte: r.endDate },
                endDate: { gte: r.startDate },
              },
              include: { employee: { select: { id: true, fullName: true } } },
            }),
          ]);

          coverage = counted.map((c) => {
            const seenEmp = new Set<string>();
            let requesterShift: {
              startAtUtc: Date | null;
              endAtUtc: Date | null;
              startTimeLocal: string | null;
              endTimeLocal: string | null;
              timezone: string;
              minimumHeadcount: number;
            } | null = null;
            const branchShifts: Array<{
              employeeId: string;
              employeeName: string;
              kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
              startAtUtc: Date | null;
              endAtUtc: Date | null;
              minimumHeadcount: number;
            }> = [];

            for (const rev of branchRevs) {
              if (toIsoDate(rev.workDate) !== c.date) continue;
              if (seenEmp.has(rev.employeeId)) continue;
              seenEmp.add(rev.employeeId);
              const minHc = rev.shiftTemplate?.minimumHeadcount ?? 1;

              if (rev.employeeId === r.employeeId && rev.kind === "SHIFT") {
                requesterShift = {
                  startAtUtc: rev.startAtUtc,
                  endAtUtc: rev.endAtUtc,
                  startTimeLocal: rev.startTimeLocal,
                  endTimeLocal: rev.endTimeLocal,
                  timezone: rev.timezone,
                  minimumHeadcount: minHc,
                };
              }

              branchShifts.push({
                employeeId: rev.employeeId,
                employeeName: rev.employee.fullName,
                kind: rev.kind,
                startAtUtc: rev.startAtUtc,
                endAtUtc: rev.endAtUtc,
                minimumHeadcount: minHc,
              });
            }

            const approvedLeavesForDate = branchLeaves.flatMap((bl) => {
              const blCounted = parseCountedDates(bl.countedDates).filter(
                (bc) => bc.date === c.date,
              );
              return blCounted.map((bc) => ({
                employeeId: bl.employeeId,
                employeeName: bl.employee.fullName,
                halfDaySession: bc.halfDaySession,
              }));
            });

            return evaluateBranchCoverageForDate({
              date: c.date,
              requestedEmployeeId: r.employeeId,
              requestedHalfDaySession: c.halfDaySession,
              requesterShift,
              branchShifts,
              approvedLeavesForDate,
            });
          });
        }
      }

      results.push({
        id: r.id,
        employeeId: r.employeeId,
        employeeName: r.employee.fullName,
        employeeCode: r.employee.employeeCode,
        jobTitle: r.employee.jobTitle,
        workplaceId: r.workplaceId,
        workplaceName: r.workplace.name,
        leaveTypeId: r.leaveTypeId,
        leaveTypeCode: r.leaveType.code,
        leaveTypeName: r.leaveType.name,
        isPaid: r.leaveType.isPaid,
        color: r.leaveType.color,
        startDate: toIsoDate(r.startDate),
        endDate: toIsoDate(r.endDate),
        halfDaySession: r.halfDaySession,
        totalHundredths: r.totalHundredths,
        countedDates: counted,
        skippedDates: skipped,
        reason: r.reason,
        status: r.status,
        reviewedByName: r.reviewedBy?.displayName ?? null,
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
        decisionNote: r.decisionNote,
        cancelReason: r.cancelReason,
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        balanceAvailableHundredths,
        coverage,
      });
    }

    return results;
  });
}

export async function getLeaveRequestDetailForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  requestId: string,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const req = await tx.leaveRequest.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: requestId,
        },
      },
      include: {
        employee: {
          select: { id: true, userId: true, fullName: true, employeeCode: true },
        },
        workplace: { select: { id: true, name: true, code: true } },
        leaveType: { select: { id: true, code: true, name: true, isPaid: true } },
        reviewedBy: { select: { displayName: true } },
      },
    });
    if (!req) throw new AppError("NOT_FOUND", "Leave request not found.");

    const isSelf = req.employee.userId === actor.userId;
    if (!isSelf && !hasPermission(actor.role, "leave:read:all")) {
      if (actor.role !== "MANAGER" || actor.workplaceId !== req.workplaceId) {
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to view this leave request.",
        );
      }
    }

    return {
      ...req,
      startDate: toIsoDate(req.startDate),
      endDate: toIsoDate(req.endDate),
      countedDates: parseCountedDates(req.countedDates),
      skippedDates: parseSkippedDates(req.skippedDates),
      reviewedAt: req.reviewedAt?.toISOString() ?? null,
      cancelledAt: req.cancelledAt?.toISOString() ?? null,
      createdAt: req.createdAt.toISOString(),
    };
  });
}

/**
 * Consolidated mobile-first Employee Self-Service Portal payload.
 */
export async function getPortalSummaryForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  nowUtc = new Date(),
) {
  const todayIso = nowUtc.toISOString().slice(0, 10);
  const weekEnd = new Date(parseIsoDate(todayIso).getTime() + 6 * 86_400_000);
  const weekEndIso = toIsoDate(weekEnd);
  const holidayEnd = new Date(parseIsoDate(todayIso).getTime() + 60 * 86_400_000);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
      },
      include: {
        primaryWorkplace: {
          select: { id: true, name: true, code: true, timezone: true },
        },
        department: { select: { name: true } },
      },
    });

    if (!employee) {
      return {
        linked: false as const,
        todayIso,
        employee: null,
        openSession: null,
        leaveBalances: [],
        upcomingSchedule: [],
        recentDailyRecords: [],
        recentRequests: [],
        upcomingHolidays: [],
        unreadNotifications: 0,
      };
    }

    const [
      openSession,
      leaveTypes,
      ledgerEntries,
      myRequests,
      publishedShifts,
      dailyRecords,
      holidays,
      unreadNotifications,
    ] = await Promise.all([
      tx.attendanceSession.findFirst({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          status: "OPEN",
        },
        include: {
          breakEvents: { orderBy: { occurredAt: "asc" } },
          dailyRecord: true,
        },
        orderBy: { clockInAt: "desc" },
      }),
      tx.leaveType.findMany({
        where: { organizationId: actor.organizationId, isActive: true },
        orderBy: [{ isPaid: "desc" }, { name: "asc" }],
      }),
      tx.leaveLedgerEntry.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        select: { leaveTypeId: true, entryType: true, deltaHundredths: true },
      }),
      tx.leaveRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        include: {
          leaveType: { select: { name: true, code: true, isPaid: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      getLatestPublishedShiftsByDateTx(
        tx,
        actor.organizationId,
        employee.id,
        todayIso,
        weekEndIso,
      ),
      tx.attendanceDailyRecord.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        orderBy: [{ workDate: "desc" }],
        take: 7,
      }),
      tx.branchHoliday.findMany({
        where: {
          organizationId: actor.organizationId,
          holidayDate: { gte: parseIsoDate(todayIso), lte: holidayEnd },
          OR: [{ workplaceId: null }, { workplaceId: employee.primaryWorkplaceId }],
        },
        orderBy: { holidayDate: "asc" },
        take: 8,
      }),
      tx.notification.count({
        where: {
          organizationId: actor.organizationId,
          recipientUserId: actor.userId,
          status: "UNREAD",
        },
      }),
    ]);

    const leaveBalances = leaveTypes.map((lt) => {
      const ltEntries = ledgerEntries.filter((e) => e.leaveTypeId === lt.id);
      const pendingSum = myRequests
        .filter((r) => r.leaveTypeId === lt.id && r.status === "PENDING")
        .reduce((s, r) => s + r.totalHundredths, 0);
      return {
        code: lt.code,
        name: lt.name,
        isPaid: lt.isPaid,
        ...summarizeLeaveBalance(lt.id, ltEntries, pendingSum),
      };
    });

    // Merge approved leave badges onto upcoming 7-day published schedule
    const approvedByDate = new Map<
      string,
      { leaveTypeName: string; isPaid: boolean; halfDaySession: HalfDaySession }
    >();
    for (const r of myRequests) {
      if (r.status !== "APPROVED" && r.status !== "CANCEL_REQUESTED") continue;
      for (const c of parseCountedDates(r.countedDates)) {
        approvedByDate.set(c.date, {
          leaveTypeName: r.leaveType.name,
          isPaid: r.leaveType.isPaid,
          halfDaySession: c.halfDaySession,
        });
      }
    }

    const upcomingSchedule = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(parseIsoDate(todayIso).getTime() + i * 86_400_000);
      const iso = toIsoDate(d);
      const rev = publishedShifts.get(iso);
      const leave = approvedByDate.get(iso) ?? null;
      const holiday = holidays.find((h) => toIsoDate(h.holidayDate) === iso);
      return {
        date: iso,
        kind: holiday ? "HOLIDAY" : rev?.kind ?? "UNSCHEDULED",
        shiftName: rev?.shiftName ?? null,
        startTimeLocal: rev?.startTimeLocal ?? null,
        endTimeLocal: rev?.endTimeLocal ?? null,
        crossesMidnight: rev?.crossesMidnight ?? false,
        workplaceName: rev?.workplace?.name ?? employee.primaryWorkplace.name,
        holidayName: holiday?.name ?? null,
        approvedLeave: leave,
      };
    });

    return {
      linked: true as const,
      todayIso,
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        jobTitle: employee.jobTitle,
        workplaceName: employee.primaryWorkplace.name,
        timezone: employee.primaryWorkplace.timezone,
        departmentName: employee.department?.name ?? null,
      },
      openSession: openSession
        ? {
            id: openSession.id,
            workDate: toIsoDate(openSession.workDate),
            clockInAt: openSession.clockInAt?.toISOString() ?? null,
            hasUnclosedBreak: openSession.dailyRecord?.hasUnclosedBreak ?? false,
          }
        : null,
      leaveBalances,
      upcomingSchedule,
      recentDailyRecords: dailyRecords.map((r) => {
        const traceObj =
          r.trace && typeof r.trace === "object" && !Array.isArray(r.trace)
            ? (r.trace as Record<string, unknown>)
            : {};
        return {
          id: r.id,
          workDate: toIsoDate(r.workDate),
          status: r.status,
          netWorkingMinutes: r.netWorkingMinutes,
          deductedBreakMinutes: r.deductedBreakMinutes,
          isLate: r.isLate,
          lateMinutes: r.lateMinutes,
          isEarlyDeparture: r.isEarlyDeparture,
          isMinimumHoursShort: r.isMinimumHoursShort,
          employeeStatusMessage:
            typeof traceObj.employeeStatusMessage === "string"
              ? traceObj.employeeStatusMessage
              : r.status,
          approvedLeave:
            traceObj.approvedLeave &&
            typeof traceObj.approvedLeave === "object"
              ? (traceObj.approvedLeave as {
                  leaveTypeName: string;
                  isPaid: boolean;
                  halfDaySession: HalfDaySession;
                  workedPortionLabel?: string | null;
                  leavePortionLabel?: string | null;
                })
              : null,
        };
      }),
      recentRequests: myRequests.slice(0, 6).map((r) => ({
        id: r.id,
        leaveTypeName: r.leaveType.name,
        isPaid: r.leaveType.isPaid,
        startDate: toIsoDate(r.startDate),
        endDate: toIsoDate(r.endDate),
        halfDaySession: r.halfDaySession,
        totalHundredths: r.totalHundredths,
        status: r.status,
        reason: r.reason,
      })),
      upcomingHolidays: holidays.map((h) => ({
        id: h.id,
        date: toIsoDate(h.holidayDate),
        name: h.name,
        isBranchSpecific: h.workplaceId !== null,
      })),
      unreadNotifications,
    };
  });
}
