/**
 * Real PostgreSQL integration tests for Phase 2 workflows under restricted `app_runtime`.
 * Covers org onboarding, branches, invites, branch/self scoping, dual-org switching,
 * CSV preview & commit, deactivation session revocation, and audit logging.
 */

import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { listAuditEventsForActor } from "../../src/modules/audit/service";
import {
  commitEmployeeCsvImport,
  createEmployee,
  deactivateEmployee,
  exportEmployeesCsvForActor,
  getEmployeeByIdForActor,
  listEmployeesForActor,
  previewEmployeeCsvImport,
} from "../../src/modules/directory/service";
import {
  acceptInviteByToken,
  createInvite,
  revokeInvite,
} from "../../src/modules/invites/service";
import {
  createDepartment,
  createOrganizationWithOwner,
  createWorkplace,
  switchActiveOrganization,
  updateOrganizationCapabilities,
} from "../../src/modules/organizations/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();
const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

async function createTestUser(label: string) {
  const id = randomUUID();
  const email = `${label}-${id.slice(0, 8)}@test.invalid`;
  const user = await prisma.userAccount.create({
    data: {
      id,
      email,
      displayName: `Test ${label}`,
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

describe("Phase 2 organizations, directory, invites, and scoped permissions", () => {
  it("runs the full owner -> manager -> employee -> dual-org -> CSV -> deactivate flow", async () => {
    const owner = await createTestUser("owner");
    const manager = await createTestUser("manager");
    const employeeUser = await createTestUser("employee");

    // 1. Owner creates Org 1 and adds two branches + department
    const org1 = await createOrganizationWithOwner(
      prisma,
      {
        name: "Phase2 Retail Org",
        slug: `p2-retail-${randomUUID().slice(0, 8)}`,
        industryTemplate: "RETAIL",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: owner.user.id, sessionId: owner.session.id },
    );
    createdOrgIds.push(org1.id);

    const ownerActor1 = {
      userId: owner.user.id,
      organizationId: org1.id,
      role: "OWNER" as const,
      workplaceId: null,
    };

    const branchA = await createWorkplace(prisma, ownerActor1, {
      code: "BR-A",
      name: "Branch Alpha",
      type: "RETAIL_BRANCH",
    });
    const branchB = await createWorkplace(prisma, ownerActor1, {
      code: "BR-B",
      name: "Branch Beta",
      type: "RETAIL_BRANCH",
    });
    await createDepartment(prisma, ownerActor1, {
      code: "SALES",
      name: "Sales",
    });

    // 2. Owner adds staff in both branches
    const empA = await createEmployee(prisma, ownerActor1, {
      employeeCode: "E-A1",
      fullName: "Alpha Staff",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchA.id,
      joinDate: "2026-01-10",
    });
    const empB = await createEmployee(prisma, ownerActor1, {
      employeeCode: "E-B1",
      fullName: "Beta Staff",
      email: employeeUser.user.email,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchB.id,
      joinDate: "2026-01-15",
    });

    // Invite branch-scoped manager for Branch A
    const mgrInvite = await createInvite(prisma, ownerActor1, {
      email: manager.user.email,
      role: "MANAGER",
      workplaceId: branchA.id,
      expiresInDays: 7,
    });

    // Also verify revoking a separate invite works
    const tempInvite = await createInvite(prisma, ownerActor1, {
      email: "temp@test.invalid",
      role: "EMPLOYEE",
      workplaceId: branchA.id,
      expiresInDays: 7,
    });
    const revoked = await revokeInvite(prisma, ownerActor1, tempInvite.invite.id);
    expect(revoked.status).toBe("REVOKED");

    // Wrong email cannot accept invite
    await expect(
      acceptInviteByToken(prisma, {
        rawToken: mgrInvite.token,
        userId: employeeUser.user.id,
        userEmail: employeeUser.user.email,
        sessionId: employeeUser.session.id,
      }),
    ).rejects.toThrow();

    // Manager accepts invite
    await acceptInviteByToken(prisma, {
      rawToken: mgrInvite.token,
      userId: manager.user.id,
      userEmail: manager.user.email,
      sessionId: manager.session.id,
    });

    // 3. Branch-scoped manager sees ONLY Branch A
    const mgrActor = {
      userId: manager.user.id,
      organizationId: org1.id,
      role: "MANAGER" as const,
      workplaceId: branchA.id,
    };
    const mgrList = await listEmployeesForActor(prisma, mgrActor);
    expect(mgrList.map((e) => e.id)).toEqual([empA.id]);
    expect(await getEmployeeByIdForActor(prisma, mgrActor, empB.id)).toBeNull();
    expect(
      await listEmployeesForActor(prisma, mgrActor, { workplaceId: branchB.id }),
    ).toEqual([]);
    const mgrExport = await exportEmployeesCsvForActor(prisma, mgrActor);
    expect(mgrExport).toContain("Alpha Staff");
    expect(mgrExport).not.toContain("Beta Staff");

    // 4. Employee accepts invite (auto-links empB by email) and sees ONLY self
    const empInvite = await createInvite(prisma, ownerActor1, {
      email: employeeUser.user.email,
      role: "EMPLOYEE",
      workplaceId: branchB.id,
      expiresInDays: 7,
    });
    await acceptInviteByToken(prisma, {
      rawToken: empInvite.token,
      userId: employeeUser.user.id,
      userEmail: employeeUser.user.email,
      sessionId: employeeUser.session.id,
    });

    const empActor = {
      userId: employeeUser.user.id,
      organizationId: org1.id,
      role: "EMPLOYEE" as const,
      workplaceId: branchB.id,
    };
    const empList = await listEmployeesForActor(prisma, empActor);
    expect(empList.map((e) => e.id)).toEqual([empB.id]);
    expect(await getEmployeeByIdForActor(prisma, empActor, empA.id)).toBeNull();

    // 5. Dual-org membership switch drops access to Org 1
    const org2 = await createOrganizationWithOwner(
      prisma,
      {
        name: "Phase2 Office Org",
        slug: `p2-office-${randomUUID().slice(0, 8)}`,
        industryTemplate: "OFFICE",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: owner.user.id, sessionId: owner.session.id },
    );
    createdOrgIds.push(org2.id);

    await switchActiveOrganization(prisma, {
      userId: owner.user.id,
      sessionId: owner.session.id,
      organizationId: org2.id,
    });
    const ownerActor2 = {
      userId: owner.user.id,
      organizationId: org2.id,
      role: "OWNER" as const,
      workplaceId: null,
    };
    expect(await getEmployeeByIdForActor(prisma, ownerActor2, empA.id)).toBeNull();

    // Switch back to Org 1
    await switchActiveOrganization(prisma, {
      userId: owner.user.id,
      sessionId: owner.session.id,
      organizationId: org1.id,
    });

    // 6. CSV import preview & commit with row-level errors
    const csv = [
      "employee_code,full_name,email,employment_type,workplace_code,department_code,join_date",
      "E-CSV1,Good Import,good.import@test.invalid,FULL_TIME,BR-A,SALES,2026-12-01",
      "E-A1,Duplicate Code,,FULL_TIME,BR-A,,2026-12-01",
      "E-BAD,Bad Branch,bad-email,FULL_TIME,MISSING,,2026-12-01",
    ].join("\n");

    const preview = await previewEmployeeCsvImport(prisma, ownerActor1, csv);
    expect(preview.summary).toEqual({
      totalRows: 3,
      validRows: 1,
      errorRows: 2,
    });

    await expect(
      commitEmployeeCsvImport(prisma, ownerActor1, csv, { skipErrors: false }),
    ).rejects.toThrow();

    const committed = await commitEmployeeCsvImport(prisma, ownerActor1, csv, {
      skipErrors: true,
    });
    expect(committed.importedCount).toBe(1);
    expect(committed.skippedErrorCount).toBe(2);

    // 7. Capability toggle persists and records audit event
    await updateOrganizationCapabilities(prisma, ownerActor1, {
      capabilities: [{ key: "kiosk", enabled: false }],
    });

    // 8. Staff deactivation revokes membership & clears activeOrganizationId on DB session
    const deactivated = await deactivateEmployee(prisma, ownerActor1, empB.id, {
      reason: "Resigned",
    });
    expect(deactivated.status).toBe("INACTIVE");

    const empSessionAfter = await prisma.authSession.findUnique({
      where: { id: employeeUser.session.id },
      select: { activeOrganizationId: true },
    });
    expect(empSessionAfter?.activeOrganizationId).toBeNull();

    // Historical record remains visible to OWNER
    const retained = await getEmployeeByIdForActor(prisma, ownerActor1, empB.id);
    expect(retained?.status).toBe("INACTIVE");
    expect(retained?.deactivationReason).toBe("Resigned");

    // 9. Audit history captures lifecycle events
    const audit = await listAuditEventsForActor(prisma, ownerActor1);
    const actions = new Set(audit.map((a) => a.action));
    expect(actions.has("organization.created")).toBe(true);
    expect(actions.has("workplace.created")).toBe(true);
    expect(actions.has("employee.created")).toBe(true);
    expect(actions.has("invite.created")).toBe(true);
    expect(actions.has("invite.accepted")).toBe(true);
    expect(actions.has("employee.csv_imported")).toBe(true);
    expect(actions.has("capability.updated")).toBe(true);
    expect(actions.has("employee.deactivated")).toBe(true);
  });
});
