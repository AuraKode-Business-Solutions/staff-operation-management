/**
 * Repeatable Phase 9 demo scenarios for `staff_ops_demo`.
 *
 * Seeds idempotently (safe to rerun; never duplicates rates, finalized attendance,
 * or financial ledger entries):
 *
 * 1. Monthly employee (Ananya Nair, BL-001) — January 2027 (31 calendar days):
 *    - Rate 1: INR 31,000.00/mo from 2026-01-01 to 2027-01-15
 *      -> 15/31 days = INR 15,000.00 exact
 *    - Rate 2 (mid-month raise): INR 37,200.00/mo from 2027-01-16 onwards
 *      -> 16/31 days = INR 19,200.00 exact
 *    - Approved overtime on 2027-01-01: 90 min (1.5h) at 1.50x on Rate 1
 *      hourly rate (31,000 / 31 / 8 = INR 125.00/hr) -> INR 281.25 exact
 *    - Total Earned: INR 34,481.25
 *    - Salary advance issued (2027-01-05): INR 5,000.00 (tracked in advance balance)
 *    - Advance repayment (2027-01-25): -INR 2,000.00 (advance balance -> INR 3,000.00)
 *    - Reimbursement (2027-01-12): +INR 1,250.00
 *    - Net Adjustments: -INR 750.00
 *    - Net Payable: INR 33,731.25
 *    - Partial payment (2027-01-20): -INR 15,000.00
 *    - Remaining Dues: INR 18,731.25
 *
 * 2. Hourly employee (Kabir Verma, BL-004) — January 2027:
 *    - Rate: INR 200.00/hr (OT 1.50x = INR 300.00/hr) from 2026-01-01 onwards
 *    - Finalized shift on 2027-01-01: 8h regular (INR 1,600.00) + 1h approved OT (INR 300.00)
 *    - Total Earned / Remaining Dues: INR 1,900.00
 *    - (Pending/incomplete Phase 6 records stay ignored!)
 */

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { recalculateDailyRecordTx } from "../src/modules/attendance/hours-service";
import { localDateTimeToUtc } from "../src/modules/rosters/time";
import { withTenantContext } from "../src/server/tenant";

const TIMEZONE = "Asia/Kolkata";

function dDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

async function ensureFinalizedOtDay(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    employeeId: string;
    workplaceId: string;
    ownerUserId: string;
    rosterId: string;
    workDate: string;
    clientTag: string;
    shiftName: string;
    clockInLocal: string;
    clockOutLocal: string;
    approvedOtMinutes: number;
    note: string;
  },
) {
  const existing = await tx.attendancePunchEvent.findFirst({
    where: {
      organizationId: params.organizationId,
      clientEventId: `${params.clientTag}-in`,
    },
    select: { sessionId: true },
  });
  if (existing?.sessionId) {
    await recalculateDailyRecordTx(tx, params.organizationId, existing.sessionId);
    return existing.sessionId;
  }

  const fixedPolicy = {
    breakHandlingMode: "FIXED_DEDUCTION" as const,
    fixedBreakMinutes: 60,
    gracePeriodMinutes: 10,
    earlyGraceMinutes: 10,
    minimumFullDayMinutes: 480,
    overtimeThresholdMinutes: 480,
  };

  const schedStart = localDateTimeToUtc(params.workDate, "09:00", TIMEZONE);
  const schedEnd = localDateTimeToUtc(params.workDate, "18:00", TIMEZONE);
  const inAt = localDateTimeToUtc(params.workDate, params.clockInLocal, TIMEZONE);
  const outAt = localDateTimeToUtc(params.workDate, params.clockOutLocal, TIMEZONE);

  const rev = await tx.rosterRevision.findFirst({
    where: {
      organizationId: params.organizationId,
      rosterId: params.rosterId,
    },
    orderBy: { revisionNumber: "desc" },
  });

  let shiftRevId: string | null = null;
  if (rev) {
    const createdRev = await tx.shiftAssignmentRevision.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        rosterRevisionId: rev.id,
        rosterId: params.rosterId,
        revisionNumber: rev.revisionNumber,
        sourceAction: "PUBLISH",
        employeeId: params.employeeId,
        workplaceId: params.workplaceId,
        workDate: dDate(params.workDate),
        kind: "SHIFT",
        timezone: TIMEZONE,
        startAtUtc: schedStart,
        endAtUtc: schedEnd,
        crossesMidnight: false,
        shiftName: params.shiftName,
        shiftType: "FIXED",
        startTimeLocal: "09:00",
        endTimeLocal: "18:00",
        resolvedPolicySnapshot: fixedPolicy as unknown as Prisma.InputJsonValue,
      },
    });
    shiftRevId = createdRev.id;
  }

  const sessionId = randomUUID();
  const inEventId = randomUUID();
  const outEventId = randomUUID();

  await tx.attendanceSession.create({
    data: {
      id: sessionId,
      organizationId: params.organizationId,
      employeeId: params.employeeId,
      workplaceId: params.workplaceId,
      workDate: dDate(params.workDate),
      timezone: TIMEZONE,
      shiftAssignmentRevisionId: shiftRevId,
      policySnapshot: fixedPolicy as unknown as Prisma.InputJsonValue,
      status: "CLOSED",
      clockInEventId: inEventId,
      clockInAt: inAt,
      clockOutEventId: outEventId,
      clockOutAt: outAt,
      hasPendingReview: false,
    },
  });

  await tx.attendancePunchEvent.createMany({
    data: [
      {
        id: inEventId,
        organizationId: params.organizationId,
        sessionId,
        employeeId: params.employeeId,
        clientEventId: `${params.clientTag}-in`,
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        punchedAt: inAt,
        workDate: dDate(params.workDate),
        timezone: TIMEZONE,
        scheduledWorkplaceId: params.workplaceId,
        matchedWorkplaceId: params.workplaceId,
        shiftAssignmentRevisionId: shiftRevId,
        resolvedPolicySnapshot: fixedPolicy as unknown as Prisma.InputJsonValue,
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        distanceMeters: 5,
        geofenceRadiusMeters: 50,
        maxAccuracyMeters: 50,
        geofenceDecision: "ACCEPTED_INSIDE",
        punchStatus: "RECORDED",
        decisionReason: "Phase 9 demo finalized shift recorded inside Central Roastery.",
        isSimulatedLocation: true,
      },
      {
        id: outEventId,
        organizationId: params.organizationId,
        sessionId,
        employeeId: params.employeeId,
        clientEventId: `${params.clientTag}-out`,
        direction: "CLOCK_OUT",
        method: "GEOFENCE",
        punchedAt: outAt,
        workDate: dDate(params.workDate),
        timezone: TIMEZONE,
        scheduledWorkplaceId: params.workplaceId,
        matchedWorkplaceId: params.workplaceId,
        shiftAssignmentRevisionId: shiftRevId,
        resolvedPolicySnapshot: fixedPolicy as unknown as Prisma.InputJsonValue,
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        distanceMeters: 6,
        geofenceRadiusMeters: 50,
        maxAccuracyMeters: 50,
        geofenceDecision: "ACCEPTED_INSIDE",
        punchStatus: "RECORDED",
        decisionReason: "Phase 9 demo finalized shift recorded inside Central Roastery.",
        isSimulatedLocation: true,
      },
    ],
  });

  if (params.approvedOtMinutes > 0) {
    await tx.attendanceAdjustment.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        sessionId,
        employeeId: params.employeeId,
        workDate: dDate(params.workDate),
        adjustmentType: "OVERTIME_APPROVAL",
        overrideMinutes: params.approvedOtMinutes,
        reason: params.note,
        approvedByUserId: params.ownerUserId,
        approvedAt: new Date(),
      },
    });
  }

  await recalculateDailyRecordTx(tx, params.organizationId, sessionId);
  return sessionId;
}

export async function seedPhase9DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    ownerUserId: string;
    empAnanyaId: string;
    empKabirId: string;
  },
) {
  await withTenantContext(prisma, params.orgId, async (tx) => {
    // Ensure payroll capability is enabled for Brightleaf Coffee & Bistro
    await tx.organizationCapability.upsert({
      where: {
        organizationId_capabilityKey: {
          organizationId: params.orgId,
          capabilityKey: "payroll",
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        capabilityKey: "payroll",
        enabled: true,
      },
      update: { enabled: true },
    });

    // 1. Ananya Nair (BL-001): Mid-month monthly rate change (Jan 1..15 vs Jan 16+)
    const ananyaRate1 = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: params.empAnanyaId,
        effectiveFrom: dDate("2026-01-01"),
      },
    });
    if (!ananyaRate1) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empAnanyaId,
          rateType: "MONTHLY",
          amountMinor: 3_100_000n, // INR 31,000.00/mo
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2026-01-01"),
          effectiveTo: dDate("2027-01-15"),
          reason: "Initial monthly salary (before mid-month raise)",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    const ananyaRate2 = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: params.empAnanyaId,
        effectiveFrom: dDate("2027-01-16"),
      },
    });
    if (!ananyaRate2) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empAnanyaId,
          rateType: "MONTHLY",
          amountMinor: 3_720_000n, // INR 37,200.00/mo
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2027-01-16"),
          effectiveTo: null,
          reason: "Mid-month salary increment (Lead Barista)",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    // 2. Kabir Verma (BL-004): Hourly employee rate
    const kabirRate = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: params.empKabirId,
        effectiveFrom: dDate("2026-01-01"),
      },
    });
    if (!kabirRate) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empKabirId,
          rateType: "HOURLY",
          amountMinor: 20_000n, // INR 200.00/hr
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2026-01-01"),
          effectiveTo: null,
          reason: "Hourly roastery barista rate",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    // 3. Finalized Phase 6 attendance records inside January 2027 for exact OT & hourly pay
    const roster = await tx.roster.findFirst({
      where: {
        organizationId: params.orgId,
        workplaceId: params.roasteryId,
        status: "PUBLISHED",
      },
      orderBy: { startDate: "desc" },
    });
    if (roster) {
      // Ananya: 2027-01-01, 09:00-20:00 (60m fixed lunch -> 10h net, 90 of 120m OT approved)
      await ensureFinalizedOtDay(tx, {
        organizationId: params.orgId,
        employeeId: params.empAnanyaId,
        workplaceId: params.roasteryId,
        ownerUserId: params.ownerUserId,
        rosterId: roster.id,
        workDate: "2027-01-01",
        clientTag: "p9-demo-ananya-ot",
        shiftName: "New Year Rush (90m OT Approved)",
        clockInLocal: "09:00",
        clockOutLocal: "20:00",
        approvedOtMinutes: 90,
        note: "Approved 90 of 120 extra minutes for New Year catering rush.",
      });

      // Kabir: 2027-01-01, 09:00-19:00 (60m fixed lunch -> 8h reg + 1h approved OT)
      await ensureFinalizedOtDay(tx, {
        organizationId: params.orgId,
        employeeId: params.empKabirId,
        workplaceId: params.roasteryId,
        ownerUserId: params.ownerUserId,
        rosterId: roster.id,
        workDate: "2027-01-01",
        clientTag: "p9-demo-kabir-final",
        shiftName: "Hourly Shift (8h + 1h OT)",
        clockInLocal: "09:00",
        clockOutLocal: "19:00",
        approvedOtMinutes: 60,
        note: "Approved 60 min overtime closing bar.",
      });
    }

    // 4. Append-only idempotent financial ledger entries for Ananya (January 2027)
    const ledgerSeeds = [
      {
        idempotencyKey: "demo-p9-ananya-adv-disb-2027-01",
        entryClass: "ADJUSTMENT" as const,
        entryType: "ADVANCE_DISBURSED" as const,
        amountMinor: 500_000n, // +INR 5,000.00 issued
        effectiveDate: "2027-01-05",
        description: "Mid-month salary advance (repaid across 2 cycles)",
        reference: "ADV-BL-2027-01",
      },
      {
        idempotencyKey: "demo-p9-ananya-reimb-2027-01",
        entryClass: "ADJUSTMENT" as const,
        entryType: "REIMBURSEMENT" as const,
        amountMinor: 125_000n, // +INR 1,250.00
        effectiveDate: "2027-01-12",
        description: "Client coffee tasting travel receipt",
        reference: "EXP-BL-2027-01",
      },
      {
        idempotencyKey: "demo-p9-ananya-partpay-2027-01",
        entryClass: "PAYMENT" as const,
        entryType: "PARTIAL_PAYMENT" as const,
        amountMinor: -1_500_000n, // -INR 15,000.00 paid
        effectiveDate: "2027-01-20",
        description: "Partial January salary transfer",
        reference: "UTR-BL-2027-01",
      },
      {
        idempotencyKey: "demo-p9-ananya-adv-repay-2027-01",
        entryClass: "ADJUSTMENT" as const,
        entryType: "ADVANCE_REPAYMENT" as const,
        amountMinor: -200_000n, // -INR 2,000.00 repaid
        effectiveDate: "2027-01-25",
        description: "Advance repayment installment 1 of 2",
        reference: "ADV-BL-2027-01",
      },
    ];

    for (const item of ledgerSeeds) {
      await tx.employeeFinancialLedgerEntry.upsert({
        where: {
          organizationId_idempotencyKey: {
            organizationId: params.orgId,
            idempotencyKey: item.idempotencyKey,
          },
        },
        create: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: params.empAnanyaId,
          entryClass: item.entryClass,
          entryType: item.entryType,
          amountMinor: item.amountMinor,
          currency: "INR",
          effectiveDate: dDate(item.effectiveDate),
          periodStart: dDate("2027-01-01"),
          periodEnd: dDate("2027-01-31"),
          description: item.description,
          reference: item.reference,
          sourceType: "DEMO_SEED",
          idempotencyKey: item.idempotencyKey,
          actorUserId: params.ownerUserId,
        },
        update: {},
      });
    }
  });
}
