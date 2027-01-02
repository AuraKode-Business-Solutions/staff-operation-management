import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  approvePayrollRun,
  closePayrollRun,
  createPayrollRun,
  getPayrollRunDetailForActor,
  getStatementByIdForActor,
  recordExternalPayrollPayment,
  recordLaterPeriodCorrection,
  reopenPayrollRun,
  reviewPayrollRun,
} from "../../src/modules/payroll/runs-service";
import { generatePayrollExportXlsx } from "../../src/modules/payroll/export-xlsx";
import {
  createFinancialLedgerEntry,
  createPayRate,
  previewPayrollForActor,
} from "../../src/modules/payroll/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();

describe("Phase 10 integration: approval, stale detection, locking, concurrency, XLSX export, reconciliation, corrections & RBAC", () => {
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

  async function seedOrg(tag: string) {
    const mkUser = async (name: string) =>
      prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p10-${name}-${tag}@test.invalid`,
          displayName: `P10 ${name} ${tag}`,
          status: "ACTIVE",
          isSynthetic: true,
        },
      });

    const [ownerU, hrU, finU, mgrU, empAU, empBU] = await Promise.all([
      mkUser("owner"),
      mkUser("hr"),
      mkUser("fin"),
      mkUser("mgr"),
      mkUser("empA"),
      mkUser("empB"),
    ]);

    const orgId = randomUUID();
    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.organization.create({
        data: {
          id: orgId,
          name: `P10 Org ${tag}`,
          slug: `p10-${tag}-${Math.floor(Math.random() * 10000)}`,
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

    const { wp, empA, empB } = await withTenantContext(prisma, orgId, async (tx) => {
      const workplace = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          code: "HQ",
          name: "Head Office",
          type: "OFFICE",
          timezone: "Asia/Kolkata",
        },
      });
      const eA = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "P10-A",
          fullName: "=Formula User A",
          email: empAU.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          userId: empAU.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const eB = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "P10-B",
          fullName: "Teammate B",
          email: empBU.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: workplace.id,
          userId: empBU.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const pairs: Array<[string, "OWNER" | "HR_PAYROLL" | "FINANCE" | "MANAGER" | "EMPLOYEE"]> = [
        [ownerU.id, "OWNER"],
        [hrU.id, "HR_PAYROLL"],
        [finU.id, "FINANCE"],
        [mgrU.id, "MANAGER"],
        [empAU.id, "EMPLOYEE"],
        [empBU.id, "EMPLOYEE"],
      ];
      for (const [uid, role] of pairs) {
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
      return { wp: workplace, empA: eA, empB: eB };
    });

    return {
      orgId,
      wp,
      empA,
      empB,
      owner: { userId: ownerU.id, organizationId: orgId, role: "OWNER" as const, workplaceId: null },
      hr: { userId: hrU.id, organizationId: orgId, role: "HR_PAYROLL" as const, workplaceId: null },
      fin: { userId: finU.id, organizationId: orgId, role: "FINANCE" as const, workplaceId: null },
      mgr: { userId: mgrU.id, organizationId: orgId, role: "MANAGER" as const, workplaceId: wp.id },
      empAActor: { userId: empAU.id, organizationId: orgId, role: "EMPLOYEE" as const, workplaceId: wp.id },
      empBActor: { userId: empBU.id, organizationId: orgId, role: "EMPLOYEE" as const, workplaceId: wp.id },
    };
  }

  it("blocks closing on missing rate & unresolved attendance, detects stale input, handles simultaneous close, matches XLSX, locks history, reconciles payments, and handles late corrections", async () => {
    const tag = `${Date.now()}`;
    const env = await seedOrg(tag);

    // Give empA a rate, deliberately omit empB's rate -> missing rate blocker!
    await createPayRate(prisma, env.owner, {
      employeeId: env.empA.id,
      rateType: "MONTHLY",
      amountMinor: "3100000", // INR 31,000.00
      effectiveFrom: "2026-01-01",
      reason: "Initial salary",
    });

    // Add unresolved/incomplete attendance day for empA inside Jan 2027
    let sessId = "";
    await withTenantContext(prisma, env.orgId, async (tx) => {
      sessId = randomUUID();
      await tx.attendanceSession.create({
        data: {
          id: sessId,
          organizationId: env.orgId,
          employeeId: env.empA.id,
          workplaceId: env.wp.id,
          workDate: new Date("2027-01-05T00:00:00.000Z"),
          timezone: "Asia/Kolkata",
          status: "NEEDS_REVIEW",
          clockInAt: new Date("2027-01-05T03:30:00.000Z"),
          hasPendingReview: true,
        },
      });
      await tx.attendanceDailyRecord.create({
        data: {
          id: randomUUID(),
          organizationId: env.orgId,
          sessionId: sessId,
          employeeId: env.empA.id,
          workplaceId: env.wp.id,
          workDate: new Date("2027-01-05T00:00:00.000Z"),
          timezone: "Asia/Kolkata",
          status: "INCOMPLETE",
          isIncomplete: true,
          breakHandlingMode: "FIXED_DEDUCTION",
        },
      });
    });

    const run = await createPayrollRun(prisma, env.owner, {
      label: "Jan 2027 Test Run",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
    });
    const rev1Check = await reviewPayrollRun(prisma, env.owner, run.id);
    expect(rev1Check.run.blockerCount).toBeGreaterThanOrEqual(2);
    await expect(approvePayrollRun(prisma, env.owner, run.id)).rejects.toThrow(/blocking/i);

    // Resolve BOTH blockers: add rate for empB and finalize empA's attendance day
    await createPayRate(prisma, env.owner, {
      employeeId: env.empB.id,
      rateType: "MONTHLY",
      amountMinor: "2480000", // INR 24,800.00
      effectiveFrom: "2026-01-01",
      reason: "Added rate",
    });
    await withTenantContext(prisma, env.orgId, async (tx) => {
      await tx.attendanceDailyRecord.updateMany({
        where: { organizationId: env.orgId, sessionId: sessId },
        data: { status: "FINAL", isIncomplete: false, payableRegularMinutes: 480 },
      });
    });

    // Review again -> 0 blockers!
    const cleanReview = await reviewPayrollRun(prisma, env.owner, run.id);
    expect(cleanReview.run.blockerCount).toBe(0);

    // Stale-input check: add a reimbursement AFTER review -> approve MUST reject!
    await createFinancialLedgerEntry(prisma, env.owner, {
      employeeId: env.empA.id,
      entryType: "REIMBURSEMENT",
      amountMinor: "100000", // +INR 1,000.00
      effectiveDate: "2027-01-12",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Late travel claim before approve",
      idempotencyKey: `p10-stale-${tag}`,
    });
    await expect(approvePayrollRun(prisma, env.owner, run.id)).rejects.toThrow(/changed after review/i);

    // Re-review cleanly, verify separated permissions on approve vs close vs payment!
    await reviewPayrollRun(prisma, env.fin, run.id);
    await expect(approvePayrollRun(prisma, env.fin, run.id)).rejects.toThrow(/permission/i);
    await approvePayrollRun(prisma, env.hr, run.id);
    await expect(closePayrollRun(prisma, env.hr, run.id)).rejects.toThrow(/permission/i);

    // Preview expected total: empA 31,000 + 1,000 = 32,000; empB 24,800 -> Total 56,800.00 (5,680,000)
    const preview = await previewPayrollForActor(prisma, env.owner, {
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
    });
    expect(preview.summary.totalRemainingDuesMinor).toBe("5680000");

    // Simultaneous close attempts -> EXACTLY ONE finalized revision (Rev 1)!
    const [c1, c2] = await Promise.all([
      closePayrollRun(prisma, env.fin, run.id, { notes: "Concurrent close 1" }),
      closePayrollRun(prisma, env.fin, run.id, { notes: "Concurrent close 2" }),
    ]);
    expect(c1.revisionNumber).toBe(1);
    expect(c2.revisionNumber).toBe(1);
    expect([c1.alreadyClosed, c2.alreadyClosed].sort()).toEqual([false, true]);

    const detailRev1 = await getPayrollRunDetailForActor(prisma, env.owner, run.id);
    expect(detailRev1.revisions).toHaveLength(1);
    expect(detailRev1.statements).toHaveLength(2);
    expect(detailRev1.reconciliation?.netPayableMinor).toBe("5680000");

    // Verify Excel export parses back identically AND neutralizes formula injection!
    const xlsx1 = await generatePayrollExportXlsx(prisma, env.fin, run.id, 1);
    const wb1 = new ExcelJS.Workbook();
    await wb1.xlsx.load(xlsx1.buffer as unknown as Parameters<typeof wb1.xlsx.load>[0]);
    const empSheet1 = wb1.getWorksheet("Employee Breakdown")!;
    expect(empSheet1.getCell("B2").value).toBe("'=Formula User A"); // sanitized!
    expect(empSheet1.getCell("O2").value).toBe(32000); // empA net payable
    expect(empSheet1.getCell("O3").value).toBe(24800); // empB net payable

    // Statement access controls: empA can see own, CANNOT see empB; mgr CANNOT export!
    const stmtA = detailRev1.statements.find((s) => s.employeeId === env.empA.id)!;
    const stmtB = detailRev1.statements.find((s) => s.employeeId === env.empB.id)!;
    const ownStmt = await getStatementByIdForActor(prisma, env.empAActor, stmtA.id);
    expect(ownStmt.netPayableMinor).toBe("3200000");
    await expect(getStatementByIdForActor(prisma, env.empAActor, stmtB.id)).rejects.toThrow(/own/i);
    await expect(generatePayrollExportXlsx(prisma, env.mgr, run.id, 1)).rejects.toThrow(/permission/i);
    await expect(generatePayrollExportXlsx(prisma, env.empAActor, run.id, 1)).rejects.toThrow(/permission/i);

    // Mutate source pay rate AFTER close -> Rev 1 statement, totals, AND re-export stay 100% frozen!
    await createPayRate(prisma, env.owner, {
      employeeId: env.empA.id,
      rateType: "MONTHLY",
      amountMinor: "4500000",
      effectiveFrom: "2027-01-16",
      supersedeOpenEnded: true,
      reason: "Post-close retro raise",
    });
    const detailAfterMutate = await getPayrollRunDetailForActor(prisma, env.owner, run.id, 1);
    expect(detailAfterMutate.hasPostCloseInputDrift).toBe(true);
    expect(detailAfterMutate.reconciliation?.netPayableMinor).toBe("5680000");
    const xlsx1Again = await generatePayrollExportXlsx(prisma, env.fin, run.id, 1);
    const wb1Again = new ExcelJS.Workbook();
    await wb1Again.xlsx.load(xlsx1Again.buffer as unknown as Parameters<typeof wb1Again.xlsx.load>[0]);
    expect(wb1Again.getWorksheet("Employee Breakdown")!.getCell("O2").value).toBe(32000);

    // Record partial payment twice with same idempotencyKey -> reduces balance ONCE!
    const pKey = `p10-pay-${tag}`;
    await expect(
      recordExternalPayrollPayment(prisma, env.hr, run.id, {
        employeeId: env.empA.id,
        amountMinor: "1200000",
        effectiveDate: "2027-02-01",
        reference: `UTR-${tag}`,
        idempotencyKey: pKey,
      }),
    ).rejects.toThrow(/permission/i);

    const pay1 = await recordExternalPayrollPayment(prisma, env.owner, run.id, {
      employeeId: env.empA.id,
      amountMinor: "1200000", // INR 12,000.00
      effectiveDate: "2027-02-01",
      reference: `UTR-${tag}`,
      idempotencyKey: pKey,
    });
    expect(pay1.duplicate).toBe(false);
    const payRetry = await recordExternalPayrollPayment(prisma, env.owner, run.id, {
      employeeId: env.empA.id,
      amountMinor: "1200000",
      effectiveDate: "2027-02-01",
      reference: `UTR-${tag}`,
      idempotencyKey: pKey,
    });
    expect(payRetry.duplicate).toBe(true);

    // Duplicate reference warning & overpayment warning surfaced without altering net payable!
    const dupRefPay = await recordExternalPayrollPayment(prisma, env.owner, run.id, {
      employeeId: env.empA.id,
      amountMinor: "2500000", // 12,000 + 25,000 = 37,000 > 32,000 net payable!
      effectiveDate: "2027-02-02",
      reference: `UTR-${tag}`,
      idempotencyKey: `p10-pay-dup-${tag}`,
    });
    expect(dupRefPay.warnings.some((w) => /duplicate payment reference/i.test(w))).toBe(true);
    expect(dupRefPay.warnings.some((w) => /exceed/i.test(w))).toBe(true);

    // Later-period correction queued into open Feb 2027 (rejects closed Jan 2027!)
    await expect(
      recordLaterPeriodCorrection(prisma, env.owner, run.id, {
        employeeId: env.empA.id,
        entryType: "ALLOWANCE",
        amountMinor: "50000",
        effectiveDate: "2027-01-25",
        targetPeriodStart: "2027-01-01",
        targetPeriodEnd: "2027-01-31",
        reason: "Should reject closed period",
        idempotencyKey: `p10-bad-corr-${tag}`,
      }),
    ).rejects.toThrow(/already-closed/i);

    await recordLaterPeriodCorrection(prisma, env.owner, run.id, {
      employeeId: env.empB.id,
      entryType: "ALLOWANCE",
      amountMinor: "50000",
      effectiveDate: "2027-02-01",
      targetPeriodStart: "2027-02-01",
      targetPeriodEnd: "2027-02-28",
      reason: "Missed shift allowance",
      idempotencyKey: `p10-good-corr-${tag}`,
    });

    // Controlled reopen & re-close -> creates Rev 2 while preserving Rev 1 AND existing payments!
    await reopenPayrollRun(prisma, env.owner, run.id, {
      reason: "Apply retroactive raise from Jan 16",
    });
    await reviewPayrollRun(prisma, env.owner, run.id);
    await approvePayrollRun(prisma, env.hr, run.id);
    const closedRev2 = await closePayrollRun(prisma, env.owner, run.id, {
      notes: "Revised close Rev 2",
    });
    expect(closedRev2.revisionNumber).toBe(2);

    const detailRev2 = await getPayrollRunDetailForActor(prisma, env.owner, run.id, 2);
    const detailRev1Old = await getPayrollRunDetailForActor(prisma, env.owner, run.id, 1);
    expect(detailRev1Old.reconciliation?.netPayableMinor).toBe("5680000");
    // Rev 2 reflects empA retro raise (15/31 * 31,000 = 15,000 + 16/31 * 45,000 = 23,225.81 + 1,000 reimb = 39,225.81) + empB 24,800 = 64,025.81!
    expect(BigInt(detailRev2.reconciliation!.netPayableMinor)).toBeGreaterThan(5_680_000n);
    // Existing payments (12,000 + 25,000 = 37,000) are retained cleanly against Rev 2!
    expect(detailRev2.reconciliation?.paymentsRecordedMinor).toBe("3700000");
    expect(detailRev2.corrections.length).toBeGreaterThanOrEqual(2);
  });
});
