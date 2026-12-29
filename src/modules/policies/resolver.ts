/**
 * Pure deterministic policy resolver (Phase 3).
 *
 * Used identically by API previews, UI previews, unit tests, worker jobs,
 * and future Phase 5/6 attendance engines.
 *
 * Precedence (highest -> lowest):
 *   1. SHIFT_ASSIGNMENT (explicit assignment policy reference — Phase 4 hook)
 *   2. EMPLOYEE (employee override)
 *   3. DEPARTMENT (team/department rule)
 *   4. WORKPLACE (branch/site rule)
 *   5. ORGANIZATION (organization default)
 *   6. BUILT_IN_DEFAULT
 */

import type { PolicyDomain, PolicyScopeType } from "@prisma/client";
import { AppError } from "../../server/errors";
import { getDefaultsForDomain, POLICY_SCOPE_PRECEDENCE } from "./types";

export interface PolicyVersionRecord {
  id: string;
  organizationId: string;
  domain: PolicyDomain;
  scopeType: PolicyScopeType;
  scopeId: string | null;
  name: string;
  version: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null; // YYYY-MM-DD | null (open-ended)
  rules: Record<string, unknown>;
}

export interface PolicySourceAttribution {
  scopeType: PolicyScopeType | "BUILT_IN_DEFAULT";
  scopeId: string | null;
  policyId: string | null;
  policyName: string;
  version: number | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

export interface ResolvePolicyInput {
  domain: PolicyDomain;
  date: string; // YYYY-MM-DD
  employeeId?: string | null;
  departmentId?: string | null;
  workplaceId?: string | null;
  /** Optional Phase 4 hook: explicit shift-assignment policy ID or scope ID. */
  shiftAssignedPolicyId?: string | null;
  policies: PolicyVersionRecord[];
}

export interface ResolvedPolicyResult {
  domain: PolicyDomain;
  date: string;
  resolved: Record<string, unknown>;
  sources: Record<string, PolicySourceAttribution>;
  matchedPolicies: Array<{
    id: string;
    name: string;
    scopeType: PolicyScopeType;
    scopeId: string | null;
    version: number;
    effectiveFrom: string;
    effectiveTo: string | null;
  }>;
}

/**
 * Returns true if two inclusive date ranges `[aFrom, aTo ?? +∞]` and `[bFrom, bTo ?? +∞]` overlap.
 */
export function dateRangesOverlap(
  aFrom: string,
  aTo: string | null,
  bFrom: string,
  bTo: string | null,
): boolean {
  const aEndsBeforeBStarts = aTo !== null && aTo < bFrom;
  const bEndsBeforeAStarts = bTo !== null && bTo < aFrom;
  return !aEndsBeforeBStarts && !bEndsBeforeAStarts;
}

/** Returns the UTC calendar date immediately before `isoDate` (`YYYY-MM-DD`). */
export function dayBeforeIso(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function isEffectiveOnDate(policy: PolicyVersionRecord, date: string): boolean {
  if (policy.effectiveFrom > date) return false;
  if (policy.effectiveTo !== null && policy.effectiveTo < date) return false;
  return true;
}

export function resolveEffectivePolicy(
  input: ResolvePolicyInput,
): ResolvedPolicyResult {
  const defaults = getDefaultsForDomain(input.domain);
  const resolved: Record<string, unknown> = { ...defaults };
  const sources: Record<string, PolicySourceAttribution> = {};

  for (const key of Object.keys(defaults)) {
    sources[key] = {
      scopeType: "BUILT_IN_DEFAULT",
      scopeId: null,
      policyId: null,
      policyName: "Platform Default",
      version: null,
      effectiveFrom: null,
      effectiveTo: null,
    };
  }

  const targetByScope: Record<PolicyScopeType, string | null | undefined> = {
    SHIFT_ASSIGNMENT: input.shiftAssignedPolicyId,
    EMPLOYEE: input.employeeId,
    DEPARTMENT: input.departmentId,
    WORKPLACE: input.workplaceId,
    ORGANIZATION: null,
  };

  const activePublished = input.policies.filter(
    (p) =>
      p.domain === input.domain &&
      p.status === "PUBLISHED" &&
      isEffectiveOnDate(p, input.date),
  );

  // Match lowest precedence -> highest so higher precedence overrides cleanly.
  const matchedPolicies: ResolvedPolicyResult["matchedPolicies"] = [];
  const reversedOrder = [...POLICY_SCOPE_PRECEDENCE].reverse();

  for (const scopeType of reversedOrder) {
    const targetId = targetByScope[scopeType];
    if (scopeType !== "ORGANIZATION" && !targetId) {
      continue;
    }

    const candidates = activePublished.filter((p) => {
      if (p.scopeType !== scopeType) return false;
      if (scopeType === "ORGANIZATION") return p.scopeId === null;
      return p.scopeId === targetId;
    });

    if (candidates.length > 1) {
      throw new AppError(
        "POLICY_AMBIGUOUS",
        `Ambiguous overlapping published ${input.domain} policies found for scope ${scopeType} on ${input.date}.`,
        {
          scopeType,
          scopeId: targetId ?? null,
          date: input.date,
          policyIds: candidates.map((c) => c.id),
        },
      );
    }

    const match = candidates[0];
    if (!match) continue;

    matchedPolicies.unshift({
      id: match.id,
      name: match.name,
      scopeType: match.scopeType,
      scopeId: match.scopeId,
      version: match.version,
      effectiveFrom: match.effectiveFrom,
      effectiveTo: match.effectiveTo,
    });

    for (const [key, value] of Object.entries(match.rules)) {
      if (value === undefined) continue;
      resolved[key] = value;
      sources[key] = {
        scopeType: match.scopeType,
        scopeId: match.scopeId,
        policyId: match.id,
        policyName: match.name,
        version: match.version,
        effectiveFrom: match.effectiveFrom,
        effectiveTo: match.effectiveTo,
      };
    }
  }

  return {
    domain: input.domain,
    date: input.date,
    resolved,
    sources,
    matchedPolicies,
  };
}
