/**
 * Real PostgreSQL integration tests for Phase 3 under restricted `app_runtime`.
 * Verifies two differently configured organizations, workplace validation & manager scope,
 * alternate work locations, starter template preview/confirm, policy precedence,
 * future-dated reproducibility, overlap rejection, capability enforcement (preserving
 * historical reads), audit trail, and cross-tenant isolation.
 */

import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { listAuditEventsForActor } from "../../src/modules/audit/service";
import { createEmployee } from "../../src/modules/directory/service";
import {
  createDepartment,
  createOrganizationWithOwner,
  updateOrganizationCapabilities,
} from "../../src/modules/organizations/service";
import {
  createPolicyDraft,
  listPoliciesForActor,
  previewResolvedPolicyForActor,
  publishPolicyDraft,
} from "../../src/modules/policies/service";
import {
  applyTemplateToOrganization,
  previewTemplateApplication,
} from "../../src/modules/templates/service";
import {
  assignAlternateWorkplace,
  createConfiguredWorkplace,
  removeAlternateWorkplace,
  updateConfiguredWorkplace,
} from "../../src/modules/workplaces/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();
const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

async function createUser(label: string) {
  const id = randomUUID();
  const user = await prisma.userAccount.create({
    data: {
      id,
      email: `${label}-${id.slice(0, 8)}@p3test.invalid`,
      displayName: `P3 ${label}`,
      status: "ACTIVE",
      isSynthetic: true,
    },
  });
  const session = await prisma.authSession.create({
    data: {
      id: randomUUID(),
      userId: user.id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  createdUserIds.push(user.id);
  return { user, session };
}

afterAll(async () => {
  for (const orgId of createdOrgIds) {
    await withTenantContext(prisma, orgId, (tx) =>
      tx.organization.delete({ where: { id: orgId } }).catch(() => null),
    );
  }
  if (createdUserIds.length > 0) {
    await prisma.userAccount.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await prisma.$disconnect();
});

describe("Phase 3 workplaces, templates, effective-dated policies, and capabilities", () => {
  it("supports two differently configured orgs with strict isolation and enforcement", async () => {
    const owner = await createUser("owner");

    // Org 1: RETAIL
    const retailOrg = await createOrganizationWithOwner(
      prisma,
      {
        name: "P3 Retail Org",
        slug: `p3-retail-${randomUUID().slice(0, 8)}`,
        industryTemplate: "RETAIL",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: owner.user.id, sessionId: owner.session.id },
    );
    createdOrgIds.push(retailOrg.id);
    const retailOwner = {
      userId: owner.user.id,
      organizationId: retailOrg.id,
      role: "OWNER" as const,
      workplaceId: null,
    };

    // Org 2: FIELD_SALES_SERVICES
    const fieldOrg = await createOrganizationWithOwner(
      prisma,
      {
        name: "P3 Field Org",
        slug: `p3-field-${randomUUID().slice(0, 8)}`,
        industryTemplate: "FIELD_SALES_SERVICES",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: owner.user.id, sessionId: owner.session.id },
    );
    createdOrgIds.push(fieldOrg.id);
    const fieldOwner = {
      userId: owner.user.id,
      organizationId: fieldOrg.id,
      role: "OWNER" as const,
      workplaceId: null,
    };

    // Retail org must immediately start with Retail template's default attendance policy (v1)
    const initialRetailPolicy = await previewResolvedPolicyForActor(
      prisma,
      retailOwner,
      { domain: "ATTENDANCE", date: "2026-12-29" },
    );
    expect(initialRetailPolicy.resolved.breakHandlingMode).toBe("ACTUAL_PUNCHES");
    expect(initialRetailPolicy.resolved.gracePeriodMinutes).toBe(10);
    expect(initialRetailPolicy.resolved.permittedAttendanceMethods).toEqual([
      "KIOSK",
      "GEOFENCE",
    ]);

    // Retail defaults have field_sales disabled -> creating FIELD_TERRITORY must fail with CAPABILITY_DISABLED
    await expect(
      createConfiguredWorkplace(prisma, retailOwner, {
        code: "TERR-1",
        name: "Blocked Field Site",
        type: "FIELD_TERRITORY",
        geofenceRadiusMeters: 100,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["FIELD_VISIT"],
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DISABLED" });

    // Field org has field_sales enabled -> creating FIELD_TERRITORY succeeds
    const territory = await createConfiguredWorkplace(prisma, fieldOwner, {
      code: "TERR-S",
      name: "South Territory",
      type: "FIELD_TERRITORY",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 150,
      latitude: 12.91,
      longitude: 77.61,
      allowRemoteAttendance: true,
      permittedAttendanceMethods: ["FIELD_VISIT", "GEOFENCE"],
    });
    expect(territory.geofenceRadiusMeters).toBe(150);

    // Coordinate pair validation: rejecting latitude without longitude
    await expect(
      createConfiguredWorkplace(prisma, retailOwner, {
        code: "BAD-CO",
        name: "Bad Coords",
        type: "RETAIL_BRANCH",
        geofenceRadiusMeters: 50,
        latitude: 12.97,
        longitude: null,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["GEOFENCE"],
      }),
    ).rejects.toThrow();

    // Retail branch defaults to 50 m geofence radius
    const storeA = await createConfiguredWorkplace(prisma, retailOwner, {
      code: "ST-A",
      name: "Store Alpha",
      type: "RETAIL_BRANCH",
      geofenceRadiusMeters: 50,
      latitude: 12.97,
      longitude: 77.59,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE"],
    });
    const storeB = await createConfiguredWorkplace(prisma, retailOwner, {
      code: "ST-B",
      name: "Store Beta",
      type: "RETAIL_BRANCH",
      geofenceRadiusMeters: 50,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE"],
    });

    // Scoped manager cannot edit ANY workplace (including outside their assigned scope)
    const scopedMgr = {
      userId: owner.user.id,
      organizationId: retailOrg.id,
      role: "MANAGER" as const,
      workplaceId: storeA.id,
    };
    await expect(
      updateConfiguredWorkplace(prisma, scopedMgr, storeB.id, {
        geofenceRadiusMeters: 200,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Alternate work location assignment & removal
    const dept = await createDepartment(prisma, retailOwner, {
      code: "SALES",
      name: "Store Sales",
    });
    const emp = await createEmployee(prisma, retailOwner, {
      employeeCode: "R-01",
      fullName: "Retail Associate",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: storeA.id,
      departmentId: dept.id,
      joinDate: "2026-01-01",
    });
    const alt = await assignAlternateWorkplace(prisma, retailOwner, {
      employeeId: emp.id,
      workplaceId: storeB.id,
      reason: "Weekend backup",
    });
    expect(alt.workplaceId).toBe(storeB.id);
    await removeAlternateWorkplace(prisma, retailOwner, alt.id);

    // Cross-tenant isolation: fieldOrg cannot edit retailOrg workplace
    await expect(
      updateConfiguredWorkplace(prisma, fieldOwner, storeA.id, {
        geofenceRadiusMeters: 999,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Starter template preview & explicit confirmation requirement
    const tplPreview = await previewTemplateApplication(
      prisma,
      retailOwner,
      "HOSPITALITY",
    );
    expect(tplPreview.hasChanges).toBe(true);

    await expect(
      applyTemplateToOrganization(prisma, retailOwner, {
        templateKey: "HOSPITALITY",
        confirm: false,
        effectiveFrom: "2026-01-01",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const applied = await applyTemplateToOrganization(prisma, retailOwner, {
      templateKey: "HOSPITALITY",
      confirm: true,
      effectiveFrom: "2026-01-01",
    });
    expect(applied.appliedTemplate).toBe("HOSPITALITY");

    // Create branch policy (grace=12) and employee override (grace=25)
    const wpDraft = await createPolicyDraft(prisma, retailOwner, {
      domain: "ATTENDANCE",
      scopeType: "WORKPLACE",
      scopeId: storeA.id,
      name: "Store A Policy",
      effectiveFrom: "2026-01-01",
      rules: { gracePeriodMinutes: 12, geofenceRadiusMeters: 75 },
    });
    await publishPolicyDraft(prisma, retailOwner, wpDraft.id);

    const empDraft = await createPolicyDraft(prisma, retailOwner, {
      domain: "ATTENDANCE",
      scopeType: "EMPLOYEE",
      scopeId: emp.id,
      name: "EMP Override",
      effectiveFrom: "2026-01-01",
      rules: { gracePeriodMinutes: 25 },
    });
    await publishPolicyDraft(prisma, retailOwner, empDraft.id);

    // Ambiguous overlap MUST be rejected with POLICY_AMBIGUOUS
    const overlapDraft = await createPolicyDraft(prisma, retailOwner, {
      domain: "ATTENDANCE",
      scopeType: "EMPLOYEE",
      scopeId: emp.id,
      name: "Conflicting Override",
      effectiveFrom: "2026-06-01",
      rules: { gracePeriodMinutes: 40 },
    });
    await expect(
      publishPolicyDraft(prisma, retailOwner, overlapDraft.id, {
        supersedePrior: false,
      }),
    ).rejects.toMatchObject({ code: "POLICY_AMBIGUOUS" });

    // Future-dated publish WITH explicit supersedePrior keeps earlier dates reproducible
    const futureDraft = await createPolicyDraft(prisma, retailOwner, {
      domain: "ATTENDANCE",
      scopeType: "EMPLOYEE",
      scopeId: emp.id,
      name: "2027 Override",
      effectiveFrom: "2027-01-01",
      rules: { gracePeriodMinutes: 8 },
    });
    await publishPolicyDraft(prisma, retailOwner, futureDraft.id, {
      supersedePrior: true,
    });

    const in2026 = await previewResolvedPolicyForActor(prisma, retailOwner, {
      domain: "ATTENDANCE",
      date: "2026-12-31",
      employeeId: emp.id,
    });
    expect(in2026.resolved.gracePeriodMinutes).toBe(25);
    expect(in2026.sources.gracePeriodMinutes?.scopeType).toBe("EMPLOYEE");
    expect(in2026.resolved.geofenceRadiusMeters).toBe(75);
    expect(in2026.sources.geofenceRadiusMeters?.scopeType).toBe("WORKPLACE");

    const in2027 = await previewResolvedPolicyForActor(prisma, retailOwner, {
      domain: "ATTENDANCE",
      date: "2027-01-01",
      employeeId: emp.id,
    });
    expect(in2027.resolved.gracePeriodMinutes).toBe(8);

    // Disable `leave` capability -> new LEAVE policy creation blocked, historical policies still readable!
    await updateOrganizationCapabilities(prisma, retailOwner, {
      capabilities: [{ key: "leave", enabled: false }],
    });
    await expect(
      createPolicyDraft(prisma, retailOwner, {
        domain: "LEAVE",
        scopeType: "ORGANIZATION",
        scopeId: null,
        name: "Blocked Leave Policy",
        effectiveFrom: "2026-01-01",
        rules: { allowHalfDay: true },
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DISABLED" });

    const history = await listPoliciesForActor(prisma, retailOwner);
    expect(history.length).toBeGreaterThanOrEqual(4);

    // Audit trail captures template apply & policy publish
    const audit = await listAuditEventsForActor(prisma, retailOwner);
    const actions = new Set(audit.map((a) => a.action));
    expect(actions.has("template.applied")).toBe(true);
    expect(actions.has("policy.published")).toBe(true);
    expect(actions.has("workplace.alternate_assigned")).toBe(true);
  });

  it("preserves lunch and clock-in settings when updating only the late allowance", async () => {
    const owner = await createUser("policy-preserve-owner");
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: "Preserve Rules Retail",
        slug: `preserve-rules-${randomUUID().slice(0, 8)}`,
        industryTemplate: "RETAIL",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: owner.user.id, sessionId: owner.session.id },
    );
    createdOrgIds.push(org.id);

    const actor = {
      userId: owner.user.id,
      organizationId: org.id,
      role: "OWNER" as const,
      workplaceId: null,
    };

    // Initial org default (v1 seeded from RETAIL template):
    // ACTUAL_PUNCHES, fixedBreakMinutes=45, methods=[KIOSK, GEOFENCE], allowRemote=false, grace=10
    const before = await previewResolvedPolicyForActor(prisma, actor, {
      domain: "ATTENDANCE",
      date: "2026-12-31",
    });
    expect(before.resolved.gracePeriodMinutes).toBe(10);
    expect(before.resolved.breakHandlingMode).toBe("ACTUAL_PUNCHES");
    expect(before.resolved.fixedBreakMinutes).toBe(45);
    expect(before.resolved.permittedAttendanceMethods).toEqual([
      "KIOSK",
      "GEOFENCE",
    ]);
    expect(before.resolved.allowRemoteAttendance).toBe(false);

    // Owner changes ONLY late allowance (10 -> 20) starting 2027-01-01
    const draft = await createPolicyDraft(prisma, actor, {
      domain: "ATTENDANCE",
      scopeType: "ORGANIZATION",
      scopeId: null,
      name: "2027 Late Allowance Update",
      effectiveFrom: "2027-01-01",
      rules: { gracePeriodMinutes: 20 },
    });
    await publishPolicyDraft(prisma, actor, draft.id, {
      supersedePrior: true,
    });

    // Day before stays 10 with original lunch & clock-in settings
    const dayBefore = await previewResolvedPolicyForActor(prisma, actor, {
      domain: "ATTENDANCE",
      date: "2026-12-31",
    });
    expect(dayBefore.resolved.gracePeriodMinutes).toBe(10);
    expect(dayBefore.resolved.breakHandlingMode).toBe("ACTUAL_PUNCHES");
    expect(dayBefore.resolved.fixedBreakMinutes).toBe(45);
    expect(dayBefore.resolved.permittedAttendanceMethods).toEqual([
      "KIOSK",
      "GEOFENCE",
    ]);

    // Effective date updates ONLY gracePeriodMinutes and preserves lunch + clock-in settings!
    const onDate = await previewResolvedPolicyForActor(prisma, actor, {
      domain: "ATTENDANCE",
      date: "2027-01-01",
    });
    expect(onDate.resolved.gracePeriodMinutes).toBe(20);
    expect(onDate.resolved.breakHandlingMode).toBe("ACTUAL_PUNCHES");
    expect(onDate.resolved.fixedBreakMinutes).toBe(45);
    expect(onDate.resolved.permittedAttendanceMethods).toEqual([
      "KIOSK",
      "GEOFENCE",
    ]);
    expect(onDate.resolved.allowRemoteAttendance).toBe(false);
    expect(onDate.sources.breakHandlingMode?.scopeType).toBe("ORGANIZATION");
    expect(onDate.sources.permittedAttendanceMethods?.scopeType).toBe(
      "ORGANIZATION",
    );

    const audit = await listAuditEventsForActor(prisma, actor);
    const pubEvent = audit.find((a) => a.action === "policy.published");
    const carried =
      ((pubEvent?.metadata as { carriedForwardFields?: string[] } | null)
        ?.carriedForwardFields ?? []);
    expect(carried).toEqual(
      expect.arrayContaining([
        "breakHandlingMode",
        "fixedBreakMinutes",
        "permittedAttendanceMethods",
        "allowRemoteAttendance",
      ]),
    );
  });
});
