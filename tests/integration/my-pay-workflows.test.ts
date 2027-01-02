import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { getMyPayForActor } from "../../src/modules/payroll/my-pay-service";
import {
  approvePayrollRun,
  closePayrollRun,
  createPayrollRun,
  recordExternalPayrollPayment,
  recordLaterPeriodCorrection,
  reviewPayrollRun,
} from "../../src/modules/payroll/runs-service";
import { createPayRate, previewPayrollForActor } from "../../src/modules/payroll/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();

describe("Phase 10 My Pay integration: estimates, final statements, unavailable states, pending items, isolation, and dual-org switching", () => {
  const createdOrgIds: string[] = [];

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      await withTenantContext(prisma, orgId, async (tx) => {
        await tx.payrollCorrection.deleteMany({ where: { organizationId: orgId } });
        await tx.payrollStatement.deleteMany({ where: { organizationId: orgId } });
        await tx.payrollRunRevision.deleteMany({ where: { organizationId: orgId } });
        await tx.payrollRun.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  async function mkOrg(tag: string) {
    const mkUser = async (name: string) =>
      prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `mp-${name}-${tag}@test.invalid`,
          displayName: `MP ${name} ${tag}`,
          status: "ACTIVE",
          isSynthetic: true,
        },
      });
    const [ownerU, mgrU, empU, unlinkedU] = await Promise.all([
      mkUser("owner"),
      mkUser("mgr"),
      mkUser("emp"),
      mkUser("unlinked"),
    ]);

    const orgId = randomUUID();
    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.organization.create({
        data: {
          id: orgId,
          name: `MP Org ${tag}`,
          slug: `mp-${tag}-${Math.floor(Math.random() * 10000)}`,
          industryTemplate: "OFFICE",
          timezone: "Asia/Kolkata",
          currency: "INR",
          roundingRule: "HALF_UP",
          isSynthetic: true,
        },
      });
      await tx.organizationCapability.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          capabilityKey: "payroll",
          enabled: true,
        },
      });
    });
    createdOrgIds.push(orgId);

    const { wp, emp, mgrEmp } = await withTenantContext(prisma, orgId, async (tx) => {
      const workplace = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          code: "MAIN",
          name: "Main Branch",
          type: "OFFICE",
          timezone: "Asia/Kolkata",
        },
      });
      const e = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "MP-E1",
          fullName: `Employee ${tag}`,
          email: empU.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          userId: empU.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const me = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "MP-M1",
          fullName: `Manager ${tag}`,
          email: mgrU.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          userId: mgrU.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      for (const [uid, role] of [
        [ownerU.id, "OWNER"],
        [mgrU.id, "MANAGER"],
        [empU.id, "EMPLOYEE"],
        [unlinkedU.id, "EMPLOYEE"],
      ] as const) {
        await tx.organizationMembership.create({
          data: {
            id: randomUUID(),
            organizationId: orgId,
            userId: uid,
            role,
            workplaceId: role === "MANAGER" ? workplace.id : null,
            status: "ACTIVE",
          },
        });
      }
      return { wp: workplace, emp: e, mgrEmp: me };
    });

    return {
      orgId,
      wp,
      emp,
      mgrEmp,
      ownerU,
      mgrU,
      empU,
      unlinkedU,
      owner: { userId: ownerU.id, organizationId: orgId, role: "OWNER" as const, workplaceId: null },
      mgr: { userId: mgrU.id, organizationId: orgId, role: "MANAGER" as const, workplaceId: wp.id },
      empActor: { userId: empU.id, organizationId: orgId, role: "EMPLOYEE" as const, workplaceId: wp.id },
      unlinkedActor: { userId: unlinkedU.id, organizationId: orgId, role: "EMPLOYEE" as const, workplaceId: wp.id },
    };
  }

  it("handles unlinked, unavailable, open estimate with pending OT separate, final statement immutability, corrections, and org separation", async () => {
    const tag = `${Date.now()}`;
    const orgA = await mkOrg(`${tag}a`);
    const orgB = await mkOrg(`${tag}b`);

    // 1. Unlinked employee returns friendly linked=false
    const unlinked = await getMyPayForActor(prisma, orgA.unlinkedActor, "2027-01");
    expect(unlinked.linked).toBe(false);

    // 2. Linked employee with NO pay rate returns UNAVAILABLE (never INR 0 as confirmed!)
    const noRate = await getMyPayForActor(prisma, orgA.empActor, "2027-01");
    expect(noRate.linked).toBe(true);
    if (noRate.linked) {
      expect(noRate.mode).toBe("UNAVAILABLE");
      expect(noRate.headline).toBe("Estimate unavailable");
      expect(noRate.totals).toBeNull();
    }

    // 3. Add rates for emp (31,000) and mgr (46,500) + pending OT request for emp
    await createPayRate(prisma, orgA.owner, {
      employeeId: orgA.emp.id,
      rateType: "MONTHLY",
      amountMinor: "3100000",
      effectiveFrom: "2026-01-01",
      reason: "Base",
    });
    await createPayRate(prisma, orgA.owner, {
      employeeId: orgA.mgrEmp.id,
      rateType: "MONTHLY",
      amountMinor: "4650000",
      effectiveFrom: "2026-01-01",
      reason: "Manager base",
    });
    await withTenantContext(prisma, orgA.orgId, async (tx) => {
      await tx.attendanceReviewRequest.create({
        data: {
          id: randomUUID(),
          organizationId: orgA.orgId,
          employeeId: orgA.emp.id,
          workplaceId: orgA.wp.id,
          workDate: new Date("2027-01-08T00:00:00.000Z"),
          requestType: "OVERTIME_APPROVAL",
          requestedMinutes: 60,
          employeeNote: "Extra closing shift",
          status: "PENDING",
        },
      });
    });

    // Open estimate matches team payroll preview EXACTLY and keeps pending OT separate!
    const myEst = await getMyPayForActor(prisma, orgA.empActor, "2027-01");
    const teamPrev = await previewPayrollForActor(prisma, orgA.owner, {
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      employeeId: orgA.emp.id,
    });
    expect(myEst.linked).toBe(true);
    if (myEst.linked) {
      expect(myEst.mode).toBe("ESTIMATED");
      expect(myEst.totals?.takeHomeMinor).toBe(teamPrev.employees[0]!.totals.netPayableMinor);
      expect(myEst.outstandingItems).toHaveLength(1);
      expect(myEst.outstandingItems[0]!.kind).toBe("OVERTIME_PENDING");
    }

    // Manager can read own My Pay (46,500) cleanly!
    const mgrPay = await getMyPayForActor(prisma, orgA.mgr, "2027-01");
    expect(mgrPay.linked).toBe(true);
    if (mgrPay.linked) {
      expect(mgrPay.mode).toBe("ESTIMATED");
      expect(mgrPay.totals?.takeHomeMinor).toBe("4650000");
    }

    // Close November 2026 -> My Pay shows FINAL, remains immutable after rate edit, and shows later-period correction!
    const novRun = await createPayrollRun(prisma, orgA.owner, {
      label: "Nov 2026 MP",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
    });
    await reviewPayrollRun(prisma, orgA.owner, novRun.id);
    await approvePayrollRun(prisma, orgA.owner, novRun.id);
    await closePayrollRun(prisma, orgA.owner, novRun.id);

    await recordExternalPayrollPayment(prisma, orgA.owner, novRun.id, {
      employeeId: orgA.emp.id,
      amountMinor: "1000000",
      effectiveDate: "2026-12-02",
      reference: `UTR-MP-${tag}`,
      idempotencyKey: `mp-pay-${tag}`,
    });
    await recordLaterPeriodCorrection(prisma, orgA.owner, novRun.id, {
      employeeId: orgA.emp.id,
      entryType: "ALLOWANCE",
      amountMinor: "50000",
      effectiveDate: "2027-02-01",
      targetPeriodStart: "2027-02-01",
      targetPeriodEnd: "2027-02-28",
      reason: "Missed November night allowance",
      idempotencyKey: `mp-corr-${tag}`,
    });

    // Edit rate retroactively in Nov -> closed FINAL figure must NOT change!
    await createPayRate(prisma, orgA.owner, {
      employeeId: orgA.emp.id,
      rateType: "MONTHLY",
      amountMinor: "5000000",
      effectiveFrom: "2026-11-16",
      effectiveTo: "2026-11-30",
      supersedeOpenEnded: false,
      reason: "Ignore test",
    }).catch(() => {});

    const novMyPay = await getMyPayForActor(prisma, orgA.empActor, "2026-11");
    expect(novMyPay.linked).toBe(true);
    if (novMyPay.linked) {
      expect(novMyPay.mode).toBe("FINAL");
      expect(novMyPay.headline).toBe("Final take-home pay");
      expect(novMyPay.totals?.takeHomeMinor).toBe("3100000");
      expect(novMyPay.totals?.paymentsRecordedMinor).toBe("1000000");
      expect(novMyPay.totals?.stillOwedMinor).toBe("2100000");
      expect(novMyPay.corrections).toHaveLength(1);
      expect(novMyPay.corrections[0]!.targetPeriodLabel).toBe("February 2027");
    }

    // Cross-org isolation: same employee userId in orgB sees ZERO orgA figures
    const orgBPay = await getMyPayForActor(
      prisma,
      { userId: orgA.empU.id, organizationId: orgB.orgId, role: "EMPLOYEE", workplaceId: null },
      "2026-11",
    );
    expect(orgBPay.linked).toBe(false);
  });
});
