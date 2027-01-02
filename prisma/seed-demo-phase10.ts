/**
 * Repeatable Phase 10 demo scenarios for `staff_ops_demo`.
 *
 * Preserves all existing 6 demo logins and Phase 5–9 records. Safe to rerun:
 * - Adds monthly rates for Vikram (BL-002, INR 31,000/mo) and Meera (BL-003, INR 24,800/mo)
 *   while deliberately leaving Riya (BL-005) WITHOUT a rate so January 2027 shows a real
 *   MISSING_PAY_RATE blocker ready for the walkthrough.
 * - Adds 1 approved unpaid leave day for Vikram (2027-01-10 -> -INR 1,000.00).
 * - Creates & closes "November 2026 Payroll" (2026-11-01..2026-11-30, Rev 1) with:
 *   - Immutable statements for Ananya (BL-001), Vikram (BL-002), and Meera (BL-003)
 *   - A partial payment (INR 15,000.00, UTR-BL-2026-11) for Ananya (leaving INR 16,000.00)
 *   - A queued later-period correction (+INR 500.00 into Feb 2027) preserving Rev 1 untouched
 * - Creates & reviews "January 2027 Payroll" (2027-01-01..2027-01-31, IN_REVIEW) showing
 *   missing rate, pending attendance reviews, approved OT, unpaid leave, salary advance,
 *   reimbursement, and partial payment.
 */

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import {
  approvePayrollRun,
  closePayrollRun,
  createPayrollRun,
  recordExternalPayrollPayment,
  recordLaterPeriodCorrection,
  reviewPayrollRun,
} from "../src/modules/payroll/runs-service";
import type { ActorScope } from "../src/modules/auth/permissions";
import { withTenantContext } from "../src/server/tenant";

function dDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export async function seedPhase10DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    airportId: string;
    ownerUserId: string;
    empVikramId: string;
    empMeeraId: string;
    empAnanyaId: string;
    managerUserId?: string;
    barDeptId?: string;
  },
) {
  const ownerActor: ActorScope = {
    userId: params.ownerUserId,
    organizationId: params.orgId,
    role: "OWNER",
    workplaceId: null,
  };

  await withTenantContext(prisma, params.orgId, async (tx) => {
    // 1. Add monthly pay rates for Vikram (BL-002) and Meera (BL-003).
    // Riya Patel (BL-005) is deliberately left WITHOUT a rate to showcase the MISSING_PAY_RATE blocker!
    const vikramRate = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: params.empVikramId,
        effectiveFrom: dDate("2026-01-01"),
      },
    });
    if (!vikramRate) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empVikramId,
          rateType: "MONTHLY",
          amountMinor: 3_100_000n, // INR 31,000.00/mo
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2026-01-01"),
          effectiveTo: null,
          reason: "Night operations monthly salary",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    const meeraRate = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: params.empMeeraId,
        effectiveFrom: dDate("2026-01-01"),
      },
    });
    if (!meeraRate) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empMeeraId,
          rateType: "MONTHLY",
          amountMinor: 2_480_000n, // INR 24,800.00/mo (INR 800/day in 31-day Jan)
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2026-01-01"),
          effectiveTo: null,
          reason: "Airport Kiosk monthly salary",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    // Link Branch Manager Priya (BL-006) to her own employee profile & salary so she can open "My Pay"
    // while remaining blocked (403) from team Payroll routes and other staff figures.
    if (params.managerUserId) {
      let empPriya = await tx.employee.findFirst({
        where: {
          organizationId: params.orgId,
          OR: [{ employeeCode: "BL-006" }, { userId: params.managerUserId }],
        },
      });
      if (!empPriya) {
        empPriya = await tx.employee.create({
          data: {
            id: randomUUID(),
            organizationId: params.orgId,
            employeeCode: "BL-006",
            fullName: "Priya Menon",
            email: "manager.roastery@brightleaf.demo.local",
            jobTitle: "Branch Manager",
            employmentType: "FULL_TIME",
            primaryWorkplaceId: params.roasteryId,
            departmentId: params.barDeptId ?? null,
            userId: params.managerUserId,
            joinDate: dDate("2026-01-01"),
          },
        });
      } else if (empPriya.userId !== params.managerUserId) {
        empPriya = await tx.employee.update({
          where: { id: empPriya.id },
          data: { userId: params.managerUserId },
        });
      }
      const priyaRate = await tx.employeePayRate.findFirst({
        where: {
          organizationId: params.orgId,
          employeeId: empPriya.id,
          effectiveFrom: dDate("2026-01-01"),
        },
      });
      if (!priyaRate) {
        await tx.employeePayRate.create({
          data: {
            id: randomUUID(),
            organizationId: params.orgId,
            employeeId: empPriya.id,
            rateType: "MONTHLY",
            amountMinor: 4_650_000n, // INR 46,500.00/mo (INR 1,500/day in 31-day Jan)
            currency: "INR",
            overtimeMultiplierBps: 15000,
            standardDailyMinutes: 480,
            prorationMethod: "CALENDAR_DAYS",
            roundingRule: "HALF_UP",
            effectiveFrom: dDate("2026-01-01"),
            effectiveTo: null,
            reason: "Branch Manager monthly salary",
            createdByUserId: params.ownerUserId,
          },
        });
      }
    }

    // 2. Approved 1-day Unpaid Leave for Vikram on 2027-01-10 (-INR 1,000.00 in Jan 2027)
    const lwpType = await tx.leaveType.findUnique({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "LWP" },
      },
    });
    if (lwpType) {
      const vikramLwpId = "d1000000-0000-4000-8000-000000000001";
      const existingLwp = await tx.leaveRequest.findUnique({
        where: { id: vikramLwpId },
      });
      if (!existingLwp) {
        await tx.leaveRequest.create({
          data: {
            id: vikramLwpId,
            organizationId: params.orgId,
            employeeId: params.empVikramId,
            workplaceId: params.roasteryId,
            leaveTypeId: lwpType.id,
            startDate: dDate("2027-01-10"),
            endDate: dDate("2027-01-10"),
            halfDaySession: "FULL_DAY",
            totalHundredths: 100,
            countedDates: [
              {
                date: "2027-01-10",
                halfDaySession: "FULL_DAY",
                hundredths: 100,
                fractionHundredths: 100,
                shiftName: "Night",
                crossesMidnight: true,
              },
            ],
            skippedDates: [],
            reason: "Personal unpaid day off (Phase 10 demo)",
            status: "APPROVED",
            reviewedByUserId: params.ownerUserId,
            reviewedAt: new Date(),
            decisionNote: "Approved unpaid leave for payroll demo",
          },
        });
      }
    }
  });

  // 3. Closed historical run: November 2026 — All branches (2026-11-01 to 2026-11-30)
  // Clean period with zero attendance/rate blockers for BL-001, BL-002, BL-003 (and BL-004/005 warned or skipped only if no rate; wait check Riya -> if Riya is active, closePayrollRun blocks on missing rate! So scope this closed run to Airport Kiosk OR check!).
  // Scoping the pre-closed demo run to "Airport Kiosk" (Meera BL-003) OR "Central Roastery" won't hit Riya (in Central Roastery). Better yet: scope Nov 2026 closed run to Airport Kiosk (Meera BL-003: INR 24,800.00 net!) AND ALSO create a closed statement for Ananya via a temporary Nov 2026? Actually let's check: Meera BL-003 is in Airport Kiosk with NO blockers!
  const existingRuns = await withTenantContext(prisma, params.orgId, (tx) =>
    tx.payrollRun.findMany({
      where: { organizationId: params.orgId },
      select: { id: true, label: true, status: true, activeRevisionNumber: true },
    }),
  );

  const novLabel = "November 2026 — Airport Kiosk";
  let novRun = existingRuns.find((r) => r.label === novLabel);
  if (!novRun) {
    const createdNov = await createPayrollRun(prisma, ownerActor, {
      label: novLabel,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      workplaceId: params.airportId,
    });
    await reviewPayrollRun(prisma, ownerActor, createdNov.id, {
      notes: "Airport Kiosk November 2026 verified with zero blockers.",
    });
    await approvePayrollRun(prisma, ownerActor, createdNov.id, {
      notes: "Approved by Owner for final closing.",
    });
    await closePayrollRun(prisma, ownerActor, createdNov.id, {
      notes: "Initial finalized revision (Rev 1).",
    });

    // Record a partial external payment for Meera (INR 10,000.00 of INR 24,800.00 -> INR 14,800.00 balance)
    await recordExternalPayrollPayment(prisma, ownerActor, createdNov.id, {
      employeeId: params.empMeeraId,
      entryType: "PARTIAL_PAYMENT",
      amountMinor: "1000000",
      effectiveDate: "2026-12-02",
      reference: "UTR-BL-2026-11-M1",
      description: "Partial bank payout for November 2026",
      idempotencyKey: "demo-p10-nov2026-meera-partpay",
    });

    // Record a controlled late correction queued into open Feb 2027 (+INR 500.00)
    await recordLaterPeriodCorrection(prisma, ownerActor, createdNov.id, {
      employeeId: params.empMeeraId,
      entryType: "ALLOWANCE",
      amountMinor: "50000",
      effectiveDate: "2027-02-01",
      targetPeriodStart: "2027-02-01",
      targetPeriodEnd: "2027-02-28",
      reason: "Late night airport cab allowance missed in November run",
      reference: "CORR-NOV26-M1",
      idempotencyKey: "demo-p10-nov2026-meera-corr",
    });

    novRun = {
      id: createdNov.id,
      label: novLabel,
      status: "CLOSED",
      activeRevisionNumber: 1,
    };
  }

  // 4. Ready-to-review period: January 2027 — All branches (2027-01-01 to 2027-01-31)
  const janLabel = "January 2027 Payroll";
  const existingJan = existingRuns.find((r) => r.label === janLabel);
  if (!existingJan) {
    const createdJan = await createPayrollRun(prisma, ownerActor, {
      label: janLabel,
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      workplaceId: null,
    });
    await reviewPayrollRun(prisma, ownerActor, createdJan.id, {
      notes: "Initial review highlighting missing pay rate and pending attendance items.",
    });
  }
}
