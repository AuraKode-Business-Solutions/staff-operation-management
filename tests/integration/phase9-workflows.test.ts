import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  createFinancialLedgerEntry,
  createPayRate,
  listLedgerForActor,
  listPayRatesForActor,
  previewPayrollForActor,
} from "../../src/modules/payroll/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();

describe("Phase 9 integration: pay rates, ledger idempotency, permissions, and RLS", () => {
  const createdOrgIds: string[] = [];

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      await withTenantContext(prisma, orgId, async (tx) => {
        await tx.organization.deleteMany({ where: { id: orgId } });
      }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  async function seedOrgWithStaff(tag: string) {
    const ownerUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p9-owner-${tag}@test.invalid`,
        displayName: `Owner ${tag}`,
        status: "ACTIVE",
        isSynthetic: true,
      },
    });
    const empUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p9-emp-${tag}@test.invalid`,
        displayName: `Emp ${tag}`,
        status: "ACTIVE",
        isSynthetic: true,
      },
    });
    const mgrUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p9-mgr-${tag}@test.invalid`,
        displayName: `Mgr ${tag}`,
        status: "ACTIVE",
        isSynthetic: true,
      },
    });

    const orgId = randomUUID();
    const organization = await withTenantContext(prisma, orgId, async (tx) => {
      const org = await tx.organization.create({
        data: {
          id: orgId,
          name: `P9 Org ${tag}`,
          slug: `p9-${tag}-${Math.floor(Math.random() * 10000)}`,
          industryTemplate: "OFFICE",
          timezone: "Asia/Kolkata",
          currency: "INR",
          roundingRule: "HALF_UP",
          isSynthetic: true,
        },
      });
      return org;
    });
    createdOrgIds.push(organization.id);

    const wp = await withTenantContext(prisma, organization.id, async (tx) => {
      await tx.organizationCapability.upsert({
        where: {
          organizationId_capabilityKey: {
            organizationId: organization.id,
            capabilityKey: "payroll",
          },
        },
        update: { enabled: true },
        create: {
          id: randomUUID(),
          organizationId: organization.id,
          capabilityKey: "payroll",
          enabled: true,
        },
      });
      const workplace = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: organization.id,
          code: "HQ",
          name: "Head Office",
          type: "OFFICE",
          timezone: "Asia/Kolkata",
        },
      });
      const emp = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: organization.id,
          employeeCode: `E-${tag}`,
          fullName: `Asha ${tag}`,
          email: empUser.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          userId: empUser.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const emp2 = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: organization.id,
          employeeCode: `E2-${tag}`,
          fullName: `Kabir ${tag}`,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      await tx.organizationMembership.create({
        data: {
          id: randomUUID(),
          organizationId: organization.id,
          userId: empUser.id,
          role: "EMPLOYEE",
          workplaceId: workplace.id,
          status: "ACTIVE",
        },
      });
      await tx.organizationMembership.create({
        data: {
          id: randomUUID(),
          organizationId: organization.id,
          userId: mgrUser.id,
          role: "MANAGER",
          workplaceId: workplace.id,
          status: "ACTIVE",
        },
      });
      return { workplace, emp, emp2 };
    });

    const ownerActor = {
      userId: ownerUser.id,
      organizationId: organization.id,
      role: "OWNER" as const,
      workplaceId: null,
    };
    const mgrActor = {
      userId: mgrUser.id,
      organizationId: organization.id,
      role: "MANAGER" as const,
      workplaceId: wp.workplace.id,
    };
    const empActor = {
      userId: empUser.id,
      organizationId: organization.id,
      role: "EMPLOYEE" as const,
      workplaceId: wp.workplace.id,
    };

    return { organization, ...wp, ownerActor, mgrActor, empActor };
  }

  it("handles mid-month rate change, overlap rejection, idempotent ledger retries, and repeatable preview", async () => {
    const tag = Date.now().toString();
    const { emp, ownerActor } = await seedOrgWithStaff(tag);

    // 1. Create initial open-ended monthly rate INR 30,000.00 from 2026-01-01
    await createPayRate(prisma, ownerActor, {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3000000",
      effectiveFrom: "2026-01-01",
      reason: "Initial salary",
    });

    // 2. Reject explicit overlap when supersedeOpenEnded=false
    await expect(
      createPayRate(prisma, ownerActor, {
        employeeId: emp.id,
        rateType: "MONTHLY",
        amountMinor: "3600000",
        effectiveFrom: "2026-04-16",
        supersedeOpenEnded: false,
        reason: "Bad overlap",
      }),
    ).rejects.toThrow(/overlap/i);

    // 3. Supersede cleanly on 2026-04-16 (closes initial rate on 2026-04-15)
    await createPayRate(prisma, ownerActor, {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3600000",
      effectiveFrom: "2026-04-16",
      supersedeOpenEnded: true,
      reason: "Mid-month promotion",
    });

    // 4. Record reimbursement + partial payment with idempotency keys
    const keyReimb = `reimb-${tag}`;
    const r1 = await createFinancialLedgerEntry(prisma, ownerActor, {
      employeeId: emp.id,
      entryType: "REIMBURSEMENT",
      amountMinor: "120000", // INR 1,200.00
      effectiveDate: "2026-04-20",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      description: "Travel claim",
      reference: "EXP-9",
      idempotencyKey: keyReimb,
    });
    expect(r1.duplicate).toBe(false);

    // Retry with identical idempotencyKey MUST NOT duplicate!
    const r2 = await createFinancialLedgerEntry(prisma, ownerActor, {
      employeeId: emp.id,
      entryType: "REIMBURSEMENT",
      amountMinor: "120000",
      effectiveDate: "2026-04-20",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      description: "Travel claim",
      reference: "EXP-9",
      idempotencyKey: keyReimb,
    });
    expect(r2.duplicate).toBe(true);
    expect(r2.entry.id).toBe(r1.entry.id);

    await createFinancialLedgerEntry(prisma, ownerActor, {
      employeeId: emp.id,
      entryType: "PARTIAL_PAYMENT",
      amountMinor: "1500000", // INR 15,000.00
      effectiveDate: "2026-04-28",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      description: "Advance bank payout",
      reference: "UTR-9",
      idempotencyKey: `pay-${tag}`,
    });

    // 5. Preview April 2026 (30 days):
    // 15d @ 30,000 = 15,000 + 15d @ 36,000 = 18,000 -> Earned = INR 33,000.00 (3,300,000)
    // + Reimbursement INR 1,200.00 (120,000) -> Net = INR 34,200.00 (3,420,000)
    // - Partial payment INR 15,000.00 (1,500,000) -> Remaining = INR 19,200.00 (1,920,000)
    const p1 = await previewPayrollForActor(prisma, ownerActor, {
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
    });
    const p2 = await previewPayrollForActor(prisma, ownerActor, {
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
    });
    expect(p1).toEqual(p2);
    expect(p1.employees).toHaveLength(1);
    expect(p1.employees[0]!.totals.earnedMinor).toBe("3300000");
    expect(p1.employees[0]!.totals.adjustmentsNetMinor).toBe("120000");
    expect(p1.employees[0]!.totals.paymentsMinor).toBe("1500000");
    expect(p1.employees[0]!.totals.remainingDuesMinor).toBe("1920000");
  });

  it("enforces role permissions and strict cross-tenant isolation", async () => {
    const tag = `${Date.now()}-iso`;
    const orgA = await seedOrgWithStaff(`${tag}a`);
    const orgB = await seedOrgWithStaff(`${tag}b`);

    await createPayRate(prisma, orgA.ownerActor, {
      employeeId: orgA.emp.id,
      rateType: "MONTHLY",
      amountMinor: "4000000",
      effectiveFrom: "2026-01-01",
      reason: "Confidential",
    });

    // MANAGER and EMPLOYEE cannot view pay rates or previews or record ledger entries
    await expect(listPayRatesForActor(prisma, orgA.mgrActor)).rejects.toThrow();
    await expect(listPayRatesForActor(prisma, orgA.empActor)).rejects.toThrow();
    await expect(
      previewPayrollForActor(prisma, orgA.mgrActor, {
        periodStart: "2026-04-01",
        periodEnd: "2026-04-30",
      }),
    ).rejects.toThrow();
    await expect(
      listLedgerForActor(prisma, orgA.empActor, { employeeId: orgA.emp2.id }),
    ).rejects.toThrow();

    // Cross-tenant isolation: Org B cannot see Org A's rates
    const orgBRates = await listPayRatesForActor(prisma, orgB.ownerActor);
    expect(orgBRates).toHaveLength(0);
  });
});
