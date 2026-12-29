/**
 * Typed, effective-dated policy version lifecycle service (Phase 3).
 *
 * Enforces:
 *   - Immutable PUBLISHED versions (edits happen via new DRAFT versions)
 *   - Ambiguous overlap rejection (`422 POLICY_AMBIGUOUS`)
 *   - Optional explicit `supersedePrior` strictly for future-dated versions
 *   - Server-side capability checks on NEW policy writes while keeping historical reads intact
 *   - Audit trail on draft creation, update, publication, and archival
 */

import { randomUUID } from "node:crypto";
import type {
  AttendanceMethod,
  PolicyDomain,
  PolicyScopeType,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  canReadEmployeeRecord,
  type ActorScope,
} from "../auth/permissions";
import {
  assertCapabilityEnabled,
  getCapabilityMapTx,
  type CapabilityMap,
} from "../organizations/capabilities";
import {
  dateRangesOverlap,
  dayBeforeIso,
  resolveEffectivePolicy,
  type PolicyVersionRecord,
  type ResolvedPolicyResult,
} from "./resolver";
import { POLICY_DOMAINS, validateRulesForDomain } from "./types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SCOPE_TYPES = [
  "ORGANIZATION",
  "WORKPLACE",
  "DEPARTMENT",
  "EMPLOYEE",
  "SHIFT_ASSIGNMENT",
] as const;

export const createPolicyDraftSchema = z.object({
  domain: z.enum(POLICY_DOMAINS).default("ATTENDANCE"),
  scopeType: z.enum(SCOPE_TYPES),
  scopeId: z.string().uuid().optional().nullable(),
  /** Optional published/draft policy to inherit existing values from when editing a rule. */
  basePolicyId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(2).max(120),
  effectiveFrom: z.string().regex(ISO_DATE_RE, "Use YYYY-MM-DD."),
  effectiveTo: z.string().regex(ISO_DATE_RE, "Use YYYY-MM-DD.").optional().nullable(),
  rules: z.record(z.unknown()),
});

export const updatePolicyDraftSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  effectiveFrom: z.string().regex(ISO_DATE_RE).optional(),
  effectiveTo: z.string().regex(ISO_DATE_RE).optional().nullable(),
  rules: z.record(z.unknown()).optional(),
});

export const publishPolicySchema = z.object({
  /** When true, caps an earlier open-ended published policy at effectiveFrom - 1 day. */
  supersedePrior: z.boolean().optional().default(false),
  /**
   * When false (default), unspecified fields in the draft are preserved from the superseded
   * prior published policy so editing one field never silently drops lunch or clock-in rules.
   */
  resetUnspecifiedFields: z.boolean().optional().default(false),
});

export const previewPolicyQuerySchema = z.object({
  domain: z.enum(POLICY_DOMAINS).default("ATTENDANCE"),
  date: z.string().regex(ISO_DATE_RE, "Use YYYY-MM-DD."),
  employeeId: z.string().uuid().optional().nullable(),
  workplaceId: z.string().uuid().optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  shiftAssignedPolicyId: z.string().uuid().optional().nullable(),
});

function parseIsoDate(dateStr: string): Date {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr) {
    throw new AppError("VALIDATION_ERROR", `Invalid calendar date: "${dateStr}".`);
  }
  return d;
}

function checkPolicyCapabilities(
  caps: CapabilityMap,
  domain: PolicyDomain,
  rules: Record<string, unknown>,
): void {
  if (domain === "LEAVE") {
    assertCapabilityEnabled(caps, "leave", "create or publish LEAVE policies");
  }
  if (domain === "PAYROLL") {
    assertCapabilityEnabled(
      caps,
      "payroll",
      "create or publish PAYROLL policies",
    );
  }
  if (domain === "ATTENDANCE") {
    const methods = rules.permittedAttendanceMethods as
      | AttendanceMethod[]
      | undefined;
    if (methods?.includes("KIOSK")) {
      assertCapabilityEnabled(caps, "kiosk", "enable KIOSK in a policy");
    }
    if (methods?.includes("GEOFENCE")) {
      assertCapabilityEnabled(caps, "geofence", "enable GEOFENCE in a policy");
    }
    if (methods?.includes("FIELD_VISIT")) {
      assertCapabilityEnabled(
        caps,
        "field_sales",
        "enable FIELD_VISIT in a policy",
      );
    }
  }
}

function toPolicyRecord(row: {
  id: string;
  organizationId: string;
  domain: PolicyDomain;
  scopeType: PolicyScopeType;
  scopeId: string | null;
  name: string;
  version: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  effectiveFrom: Date;
  effectiveTo: Date | null;
  rules: Prisma.JsonValue;
}): PolicyVersionRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    domain: row.domain,
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    name: row.name,
    version: row.version,
    status: row.status,
    effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString().slice(0, 10) : null,
    rules: (row.rules as Record<string, unknown> | null) ?? {},
  };
}

/**
 * Lists policy versions in the caller's organization.
 * Intentionally does NOT block reads when a capability is disabled so authorized
 * users can inspect historical policy records.
 */
export async function listPoliciesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  filters: {
    domain?: PolicyDomain;
    status?: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    scopeType?: PolicyScopeType;
  } = {},
) {
  assertPermission(actor.role, "policy:read");

  return withTenantContext(prisma, actor.organizationId, (tx) =>
    tx.policyVersion.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(filters.domain ? { domain: filters.domain } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.scopeType ? { scopeType: filters.scopeType } : {}),
      },
      include: {
        author: { select: { id: true, displayName: true, email: true } },
        publishedBy: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [
        { domain: "asc" },
        { scopeType: "asc" },
        { effectiveFrom: "desc" },
        { version: "desc" },
      ],
    }),
  );
}

export async function createPolicyDraft(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createPolicyDraftSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "policy:write");
  const data = createPolicyDraftSchema.parse(input);

  const scopeId = data.scopeType === "ORGANIZATION" ? null : data.scopeId ?? null;
  if (data.scopeType !== "ORGANIZATION" && !scopeId) {
    throw new AppError(
      "VALIDATION_ERROR",
      `scopeId is required for scopeType ${data.scopeType}.`,
    );
  }
  if (data.scopeType === "ORGANIZATION" && data.scopeId) {
    throw new AppError(
      "VALIDATION_ERROR",
      "scopeId must be omitted for ORGANIZATION scope.",
    );
  }

  const effectiveFromDate = parseIsoDate(data.effectiveFrom);
  const effectiveToDate = data.effectiveTo ? parseIsoDate(data.effectiveTo) : null;
  if (effectiveToDate && effectiveToDate < effectiveFromDate) {
    throw new AppError(
      "VALIDATION_ERROR",
      "effectiveTo cannot be earlier than effectiveFrom.",
    );
  }

  const validatedRules = validateRulesForDomain(data.domain, data.rules);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    let mergedRules = validatedRules;
    if (data.basePolicyId) {
      const basePolicy = await tx.policyVersion.findFirst({
        where: {
          id: data.basePolicyId,
          organizationId: actor.organizationId,
          domain: data.domain,
          scopeType: data.scopeType,
          scopeId,
        },
        select: { rules: true },
      });
      if (!basePolicy) {
        throw new AppError(
          "NOT_FOUND",
          "The base rule you are editing could not be found in this scope.",
        );
      }
      const priorRules = (basePolicy.rules as Record<string, unknown> | null) ?? {};
      mergedRules = { ...priorRules, ...validatedRules };
    }

    const caps = await getCapabilityMapTx(tx, actor.organizationId);
    checkPolicyCapabilities(caps, data.domain, mergedRules);

    // Verify scope entity belongs to the active organization (tenant safety).
    if (data.scopeType === "WORKPLACE" && scopeId) {
      const exists = await tx.workplace.findFirst({
        where: { id: scopeId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!exists) {
        throw new AppError("NOT_FOUND", "Target workplace not found.");
      }
    } else if (data.scopeType === "DEPARTMENT" && scopeId) {
      const exists = await tx.department.findFirst({
        where: { id: scopeId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!exists) {
        throw new AppError("NOT_FOUND", "Target department not found.");
      }
    } else if (data.scopeType === "EMPLOYEE" && scopeId) {
      const exists = await tx.employee.findFirst({
        where: { id: scopeId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!exists) {
        throw new AppError("NOT_FOUND", "Target employee not found.");
      }
    }

    const agg = await tx.policyVersion.aggregate({
      where: {
        organizationId: actor.organizationId,
        domain: data.domain,
        scopeType: data.scopeType,
        scopeId,
      },
      _max: { version: true },
    });

    const created = await tx.policyVersion.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        domain: data.domain,
        scopeType: data.scopeType,
        scopeId,
        name: data.name,
        version: (agg._max.version ?? 0) + 1,
        status: "DRAFT",
        effectiveFrom: effectiveFromDate,
        effectiveTo: effectiveToDate,
        rules: mergedRules as Prisma.InputJsonValue,
        authorUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "policy.draft_created",
      entityType: "policy_version",
      entityId: created.id,
      metadata: {
        domain: created.domain,
        scopeType: created.scopeType,
        scopeId: created.scopeId,
        version: created.version,
        effectiveFrom: data.effectiveFrom,
        effectiveTo: data.effectiveTo ?? null,
      },
      correlationId,
    });

    return created;
  });
}

export async function updatePolicyDraft(
  prisma: PrismaClient,
  actor: ActorScope,
  policyId: string,
  input: z.infer<typeof updatePolicyDraftSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "policy:write");
  const data = updatePolicyDraftSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.policyVersion.findUnique({
      where: { id: policyId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Policy version not found.");
    }
    if (existing.status !== "DRAFT") {
      throw new AppError(
        "CONFLICT",
        "Only DRAFT policy versions can be edited. Create a new draft version to change published rules.",
      );
    }

    const nextRules = data.rules
      ? validateRulesForDomain(existing.domain, data.rules)
      : undefined;

    if (nextRules) {
      const caps = await getCapabilityMapTx(tx, actor.organizationId);
      checkPolicyCapabilities(caps, existing.domain, nextRules);
    }

    const effFrom = data.effectiveFrom
      ? parseIsoDate(data.effectiveFrom)
      : existing.effectiveFrom;
    const effTo =
      data.effectiveTo === undefined
        ? existing.effectiveTo
        : data.effectiveTo
          ? parseIsoDate(data.effectiveTo)
          : null;
    if (effTo && effTo < effFrom) {
      throw new AppError(
        "VALIDATION_ERROR",
        "effectiveTo cannot be earlier than effectiveFrom.",
      );
    }

    const updated = await tx.policyVersion.update({
      where: { id: policyId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        effectiveFrom: effFrom,
        effectiveTo: effTo,
        ...(nextRules ? { rules: nextRules as Prisma.InputJsonValue } : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "policy.draft_updated",
      entityType: "policy_version",
      entityId: updated.id,
      metadata: {
        changedFields: Object.keys(data),
        version: updated.version,
      },
      correlationId,
    });

    return updated;
  });
}

export async function publishPolicyDraft(
  prisma: PrismaClient,
  actor: ActorScope,
  policyId: string,
  options: { supersedePrior?: boolean; resetUnspecifiedFields?: boolean } = {},
  correlationId?: string,
) {
  assertPermission(actor.role, "policy:publish");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const draft = await tx.policyVersion.findUnique({
      where: { id: policyId },
    });
    if (!draft || draft.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Policy version not found.");
    }
    if (draft.status !== "DRAFT") {
      throw new AppError(
        "CONFLICT",
        `Policy version is already ${draft.status}.`,
      );
    }

    const draftRules = (draft.rules as Record<string, unknown> | null) ?? {};
    const finalRules: Record<string, unknown> = { ...draftRules };
    const carriedForwardFields: string[] = [];

    const draftFrom = draft.effectiveFrom.toISOString().slice(0, 10);
    const draftTo = draft.effectiveTo
      ? draft.effectiveTo.toISOString().slice(0, 10)
      : null;

    // Fetch existing PUBLISHED policies for the exact same scope to detect ambiguous overlaps.
    const publishedPeers = await tx.policyVersion.findMany({
      where: {
        organizationId: actor.organizationId,
        domain: draft.domain,
        scopeType: draft.scopeType,
        scopeId: draft.scopeId,
        status: "PUBLISHED",
      },
      orderBy: { effectiveFrom: "desc" },
    });

    for (const peer of publishedPeers) {
      const peerFrom = peer.effectiveFrom.toISOString().slice(0, 10);
      const peerTo = peer.effectiveTo
        ? peer.effectiveTo.toISOString().slice(0, 10)
        : null;

      if (dateRangesOverlap(draftFrom, draftTo, peerFrom, peerTo)) {
        // Explicit future-dated superseding: only allowed when peer is open-ended AND starts strictly earlier.
        if (options.supersedePrior && peerTo === null && peerFrom < draftFrom) {
          if (!options.resetUnspecifiedFields) {
            const peerRules = (peer.rules as Record<string, unknown> | null) ?? {};
            for (const [k, v] of Object.entries(peerRules)) {
              if (finalRules[k] === undefined) {
                finalRules[k] = v;
                carriedForwardFields.push(k);
              }
            }
          }
          const capped = dayBeforeIso(draftFrom);
          await tx.policyVersion.update({
            where: { id: peer.id },
            data: { effectiveTo: new Date(`${capped}T00:00:00.000Z`) },
          });
        } else {
          throw new AppError(
            "POLICY_AMBIGUOUS",
            `This change overlaps with "${peer.name}" (v${peer.version}, active ${peerFrom} to ${peerTo ?? "ongoing"}). Choose a later start date or turn on "Replace earlier rule from the new start date".`,
            {
              conflictingPolicyId: peer.id,
              conflictingVersion: peer.version,
              conflictingEffectiveFrom: peerFrom,
              conflictingEffectiveTo: peerTo,
            },
          );
        }
      }
    }

    // Validate capabilities against the final merged rule set before publishing.
    const caps = await getCapabilityMapTx(tx, actor.organizationId);
    checkPolicyCapabilities(caps, draft.domain, finalRules);

    const published = await tx.policyVersion.update({
      where: { id: draft.id },
      data: {
        rules: finalRules as Prisma.InputJsonValue,
        status: "PUBLISHED",
        publishedByUserId: actor.userId,
        publishedAt: new Date(),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "policy.published",
      entityType: "policy_version",
      entityId: published.id,
      metadata: {
        domain: published.domain,
        scopeType: published.scopeType,
        scopeId: published.scopeId,
        version: published.version,
        effectiveFrom: draftFrom,
        effectiveTo: draftTo,
        supersededPrior: Boolean(options.supersedePrior),
        resetUnspecifiedFields: Boolean(options.resetUnspecifiedFields),
        carriedForwardFields,
      },
      correlationId,
    });

    return published;
  });
}

export async function previewResolvedPolicyForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof previewPolicyQuerySchema>,
): Promise<ResolvedPolicyResult & { context: Record<string, string | null> }> {
  assertPermission(actor.role, "policy:read");
  const data = previewPolicyQuerySchema.parse(input);
  parseIsoDate(data.date);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    let employeeId: string | null = data.employeeId ?? null;
    let workplaceId: string | null = data.workplaceId ?? null;
    let departmentId: string | null = data.departmentId ?? null;

    if (employeeId) {
      const emp = await tx.employee.findFirst({
        where: { id: employeeId, organizationId: actor.organizationId },
        select: {
          id: true,
          organizationId: true,
          primaryWorkplaceId: true,
          departmentId: true,
          userId: true,
        },
      });
      if (!emp || !canReadEmployeeRecord(actor, emp)) {
        throw new AppError("NOT_FOUND", "Employee not found.");
      }
      employeeId = emp.id;
      workplaceId = workplaceId ?? emp.primaryWorkplaceId;
      departmentId = departmentId ?? emp.departmentId;
    }

    const policies = await tx.policyVersion.findMany({
      where: {
        organizationId: actor.organizationId,
        domain: data.domain,
        status: "PUBLISHED",
      },
    });

    const result = resolveEffectivePolicy({
      domain: data.domain,
      date: data.date,
      employeeId,
      workplaceId,
      departmentId,
      shiftAssignedPolicyId: data.shiftAssignedPolicyId ?? null,
      policies: policies.map(toPolicyRecord),
    });

    return {
      ...result,
      context: {
        employeeId,
        workplaceId,
        departmentId,
        shiftAssignedPolicyId: data.shiftAssignedPolicyId ?? null,
      },
    };
  });
}
