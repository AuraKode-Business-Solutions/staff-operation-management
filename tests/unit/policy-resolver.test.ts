import { describe, expect, it } from "vitest";
import {
  dateRangesOverlap,
  dayBeforeIso,
  resolveEffectivePolicy,
  type PolicyVersionRecord,
} from "../../src/modules/policies/resolver";
import { attendancePolicyRulesSchema } from "../../src/modules/policies/types";
import { STARTER_TEMPLATE_LIST } from "../../src/modules/templates/catalog";
import { AppError } from "../../src/server/errors";

const ORG = "11111111-1111-4111-8111-111111111111";
const WP = "22222222-2222-4222-8222-222222222222";
const DEPT = "33333333-3333-4333-8333-333333333333";
const EMP = "44444444-4444-4444-8444-444444444444";
const SHIFT_POLICY = "55555555-5555-4555-8555-555555555555";

function makePolicy(
  overrides: Partial<PolicyVersionRecord>,
): PolicyVersionRecord {
  return {
    id: overrides.id ?? "aaaaaaaa-0000-4000-8000-000000000001",
    organizationId: ORG,
    domain: "ATTENDANCE",
    scopeType: "ORGANIZATION",
    scopeId: null,
    name: "Default",
    version: 1,
    status: "PUBLISHED",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    rules: {},
    ...overrides,
  };
}

describe("Phase 3 policy resolver precedence & effective dates", () => {
  it("resolves all 5 precedence scopes including Phase 4 shift-assignment fixture", () => {
    const policies: PolicyVersionRecord[] = [
      makePolicy({
        id: "p-org",
        scopeType: "ORGANIZATION",
        scopeId: null,
        name: "Org Default",
        rules: {
          gracePeriodMinutes: 15,
          earlyGraceMinutes: 15,
          fixedBreakMinutes: 60,
          geofenceRadiusMeters: 50,
          overtimeThresholdMinutes: 480,
        },
      }),
      makePolicy({
        id: "p-wp",
        scopeType: "WORKPLACE",
        scopeId: WP,
        name: "Warehouse Rule",
        rules: {
          geofenceRadiusMeters: 100,
          earlyGraceMinutes: 5,
        },
      }),
      makePolicy({
        id: "p-dept",
        scopeType: "DEPARTMENT",
        scopeId: DEPT,
        name: "Field Dept Rule",
        rules: {
          gracePeriodMinutes: 20,
          allowRemoteAttendance: true,
        },
      }),
      makePolicy({
        id: "p-emp",
        scopeType: "EMPLOYEE",
        scopeId: EMP,
        name: "Senior Rep Override",
        rules: {
          gracePeriodMinutes: 30,
        },
      }),
      // Fixture simulating Phase 4 roster shift-assignment policy override
      makePolicy({
        id: "p-shift",
        scopeType: "SHIFT_ASSIGNMENT",
        scopeId: SHIFT_POLICY,
        name: "Festival Overnight Shift Policy",
        rules: {
          overtimeThresholdMinutes: 420,
        },
      }),
    ];

    const result = resolveEffectivePolicy({
      domain: "ATTENDANCE",
      date: "2026-12-29",
      workplaceId: WP,
      departmentId: DEPT,
      employeeId: EMP,
      shiftAssignedPolicyId: SHIFT_POLICY,
      policies,
    });

    expect(result.resolved.overtimeThresholdMinutes).toBe(420);
    expect(result.sources.overtimeThresholdMinutes?.scopeType).toBe(
      "SHIFT_ASSIGNMENT",
    );

    expect(result.resolved.gracePeriodMinutes).toBe(30);
    expect(result.sources.gracePeriodMinutes?.scopeType).toBe("EMPLOYEE");

    expect(result.resolved.allowRemoteAttendance).toBe(true);
    expect(result.sources.allowRemoteAttendance?.scopeType).toBe("DEPARTMENT");

    expect(result.resolved.geofenceRadiusMeters).toBe(100);
    expect(result.sources.geofenceRadiusMeters?.scopeType).toBe("WORKPLACE");

    expect(result.resolved.fixedBreakMinutes).toBe(60);
    expect(result.sources.fixedBreakMinutes?.scopeType).toBe("ORGANIZATION");
  });

  it("keeps historical dates reproducible when a future version exists", () => {
    const policies: PolicyVersionRecord[] = [
      makePolicy({
        id: "v1",
        version: 1,
        name: "2026 Policy",
        effectiveFrom: "2026-01-01",
        effectiveTo: "2026-12-31",
        rules: { gracePeriodMinutes: 10 },
      }),
      makePolicy({
        id: "v2",
        version: 2,
        name: "2027 Policy",
        effectiveFrom: "2027-01-01",
        effectiveTo: null,
        rules: { gracePeriodMinutes: 5 },
      }),
      // Drafts must NEVER affect resolution
      makePolicy({
        id: "v3-draft",
        version: 3,
        status: "DRAFT",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        rules: { gracePeriodMinutes: 99 },
      }),
    ];

    const past = resolveEffectivePolicy({
      domain: "ATTENDANCE",
      date: "2026-12-31",
      policies,
    });
    expect(past.resolved.gracePeriodMinutes).toBe(10);
    expect(past.sources.gracePeriodMinutes?.version).toBe(1);

    const future = resolveEffectivePolicy({
      domain: "ATTENDANCE",
      date: "2027-01-01",
      policies,
    });
    expect(future.resolved.gracePeriodMinutes).toBe(5);
    expect(future.sources.gracePeriodMinutes?.version).toBe(2);
  });

  it("throws POLICY_AMBIGUOUS when two published policies overlap the same scope", () => {
    const policies: PolicyVersionRecord[] = [
      makePolicy({ id: "a", effectiveFrom: "2026-01-01", effectiveTo: null }),
      makePolicy({ id: "b", effectiveFrom: "2026-06-01", effectiveTo: "2026-12-31" }),
    ];

    expect(() =>
      resolveEffectivePolicy({
        domain: "ATTENDANCE",
        date: "2026-07-01",
        policies,
      }),
    ).toThrow(AppError);
  });

  it("handles inclusive date range overlap and dayBeforeIso cleanly", () => {
    expect(dateRangesOverlap("2026-01-01", "2026-06-30", "2026-07-01", null)).toBe(false);
    expect(dateRangesOverlap("2026-01-01", "2026-07-01", "2026-07-01", null)).toBe(true);
    expect(dateRangesOverlap("2026-01-01", null, "2027-01-01", null)).toBe(true);
    expect(dayBeforeIso("2027-01-01")).toBe("2026-12-31");
  });

  it("validates all 5 starter templates against typed attendance policy schema", () => {
    const keys = STARTER_TEMPLATE_LIST.map((t) => t.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "OFFICE",
        "RETAIL",
        "WAREHOUSE_DISTRIBUTION",
        "HOSPITALITY",
        "FIELD_SALES_SERVICES",
      ]),
    );
    for (const tpl of STARTER_TEMPLATE_LIST) {
      expect(() =>
        attendancePolicyRulesSchema.parse(tpl.defaultAttendanceRules),
      ).not.toThrow();
    }
  });
});
