/**
 * Repeatable Phase 7 demo scenarios for `staff_ops_demo`.
 *
 * Called from `prisma/seed-demo.ts` AFTER preflight DB/migration guards pass.
 * Preserves existing demo logins and uses deterministic idempotency keys so
 * rerunning `pnpm demo:seed` or `pnpm demo:refresh` never duplicates entries.
 */

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { recalculateDailyRecordTx } from "../src/modules/attendance/hours-service";
import { createEmployee } from "../src/modules/directory/service";
import type { ActorScope } from "../src/modules/auth/permissions";
import { addDaysIso, localDateTimeToUtc } from "../src/modules/rosters/time";
import { withTenantContext } from "../src/server/tenant";

const TIMEZONE = "Asia/Kolkata";

function dDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export async function seedPhase7DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    airportId: string;
    barDeptId: string;
    ownerUserId: string;
    empAnanyaId: string;
    empVikramId: string;
    empMeeraId: string;
    empKabirId: string;
    todayIso: string;
  },
) {
  const { orgId, roasteryId, airportId, barDeptId, ownerUserId, todayIso } =
    params;
  const yesterdayIso = addDaysIso(todayIso, -1);
  const pendingDateIso = addDaysIso(todayIso, 2);
  const approvedCancelDateIso = addDaysIso(todayIso, 4);
  const holidayDateIso = addDaysIso(todayIso, 5);

  const ownerActor: ActorScope = {
    userId: ownerUserId,
    organizationId: orgId,
    role: "OWNER",
    workplaceId: null,
  };

  // Ensure Riya Patel (BL-005) exists for the partial-shift + approved half-day demo
  let empRiya = await withTenantContext(prisma, orgId, (tx) =>
    tx.employee.findFirst({
      where: { organizationId: orgId, employeeCode: "BL-005" },
    }),
  );
  if (!empRiya) {
    empRiya = await createEmployee(prisma, ownerActor, {
      employeeCode: "BL-005",
      fullName: "Riya Patel",
      email: "riya.demo@brightleaf.demo.local",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: roasteryId,
      departmentId: barDeptId,
      joinDate: "2026-02-01",
    });
  }

  await withTenantContext(prisma, orgId, async (tx) => {
    // 1. Ensure `leave` and `employee_portal` capabilities are enabled
    for (const key of ["leave", "employee_portal"] as const) {
      await tx.organizationCapability.upsert({
        where: {
          organizationId_capabilityKey: {
            organizationId: orgId,
            capabilityKey: key,
          },
        },
        create: {
          id: randomUUID(),
          organizationId: orgId,
          capabilityKey: key,
          enabled: true,
        },
        update: { enabled: true },
      });
    }

    // 2. Paid & unpaid leave types
    const casualType = await tx.leaveType.upsert({
      where: {
        organizationId_code: { organizationId: orgId, code: "CL" },
      },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        code: "CL",
        name: "Casual Leave (Paid)",
        isPaid: true,
        allowHalfDay: true,
        maxCarryoverHundredths: 500,
        annualGrantHundredths: 1200,
        monthlyAccrualHundredths: 100,
        requiresApproval: true,
        color: "teal",
        isActive: true,
      },
      update: { isActive: true, isPaid: true, allowHalfDay: true },
    });

    await tx.leaveType.upsert({
      where: {
        organizationId_code: { organizationId: orgId, code: "LWP" },
      },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        code: "LWP",
        name: "Unpaid Leave",
        isPaid: false,
        allowHalfDay: true,
        maxCarryoverHundredths: 0,
        annualGrantHundredths: 0,
        monthlyAccrualHundredths: 0,
        requiresApproval: true,
        color: "slate",
        isActive: true,
      },
      update: { isActive: true, isPaid: false, allowHalfDay: true },
    });

    // 3. Upcoming branch holiday so employees see automatic holiday skipping
    const existingHoliday = await tx.branchHoliday.findFirst({
      where: {
        organizationId: orgId,
        workplaceId: roasteryId,
        name: "Founder's Coffee Day",
      },
    });
    if (!existingHoliday) {
      await tx.branchHoliday.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          workplaceId: roasteryId,
          holidayDate: dDate(holidayDateIso),
          name: "Founder's Coffee Day",
          isRecurring: false,
          notes: "Annual roastery tasting holiday (skipped automatically in leave requests).",
        },
      });
    }

    // 4. Idempotent opening balances for all 5 Bistro staff
    const staffIds = [
      params.empAnanyaId,
      params.empVikramId,
      params.empMeeraId,
      params.empKabirId,
      empRiya!.id,
    ];
    for (const empId of staffIds) {
      await tx.leaveLedgerEntry.upsert({
        where: {
          organizationId_employeeId_leaveTypeId_idempotencyKey: {
            organizationId: orgId,
            employeeId: empId,
            leaveTypeId: casualType.id,
            idempotencyKey: "demo-p7-opening-2026",
          },
        },
        create: {
          id: randomUUID(),
          organizationId: orgId,
          employeeId: empId,
          leaveTypeId: casualType.id,
          entryType: "OPENING",
          deltaHundredths: 1200,
          effectiveDate: dDate("2026-01-01"),
          idempotencyKey: "demo-p7-opening-2026",
          note: "2026 annual opening Casual Leave balance (12 days)",
          actorUserId: ownerUserId,
        },
        update: {},
      });
    }

    // Add one visible monthly accrual entry for Ananya so her ledger shows history (+1 day = 13 granted)
    await tx.leaveLedgerEntry.upsert({
      where: {
        organizationId_employeeId_leaveTypeId_idempotencyKey: {
          organizationId: orgId,
          employeeId: params.empAnanyaId,
          leaveTypeId: casualType.id,
          idempotencyKey: "demo-p7-accrual-2026-12",
        },
      },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        employeeId: params.empAnanyaId,
        leaveTypeId: casualType.id,
        entryType: "ACCRUAL",
        deltaHundredths: 100,
        effectiveDate: dDate("2026-12-01"),
        idempotencyKey: "demo-p7-accrual-2026-12",
        note: "December 2026 monthly accrual (1 day)",
        actorUserId: ownerUserId,
      },
      update: {},
    });

    // 5. Ananya Nair: Approved full-day leave ready to cancel & restore (uses 1 day)
    const ananyaApprovedId = "d7000000-0000-4000-8000-000000000001";
    const existingApproved = await tx.leaveRequest.findUnique({
      where: { id: ananyaApprovedId },
    });
    if (!existingApproved) {
      await tx.leaveRequest.create({
        data: {
          id: ananyaApprovedId,
          organizationId: orgId,
          employeeId: params.empAnanyaId,
          workplaceId: roasteryId,
          leaveTypeId: casualType.id,
          startDate: dDate(approvedCancelDateIso),
          endDate: dDate(approvedCancelDateIso),
          halfDaySession: "FULL_DAY",
          totalHundredths: 100,
          countedDates: [
            {
              date: approvedCancelDateIso,
              halfDaySession: "FULL_DAY",
              hundredths: 100,
              shiftName: "Morning",
              crossesMidnight: false,
            },
          ],
          skippedDates: [],
          reason: "Personal errand (approved demo leave — ready to cancel)",
          status: "APPROVED",
          reviewedByUserId: ownerUserId,
          reviewedAt: new Date(),
          decisionNote: "Approved for demo walkthrough",
        },
      });
    }
    await tx.leaveLedgerEntry.upsert({
      where: {
        organizationId_employeeId_leaveTypeId_idempotencyKey: {
          organizationId: orgId,
          employeeId: params.empAnanyaId,
          leaveTypeId: casualType.id,
          idempotencyKey: `approve:${ananyaApprovedId}`,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        employeeId: params.empAnanyaId,
        leaveTypeId: casualType.id,
        entryType: "LEAVE_APPROVED",
        deltaHundredths: -100,
        effectiveDate: dDate(approvedCancelDateIso),
        leaveRequestId: ananyaApprovedId,
        idempotencyKey: `approve:${ananyaApprovedId}`,
        note: `Approved Casual Leave (Paid) (Full day) starting ${approvedCancelDateIso}`,
        actorUserId: ownerUserId,
      },
      update: {},
    });

    // 6. Ananya Nair: Pending half-day (afternoon) request for Priya to review
    const ananyaPendingId = "d7000000-0000-4000-8000-000000000002";
    const existingPending = await tx.leaveRequest.findUnique({
      where: { id: ananyaPendingId },
    });
    if (!existingPending) {
      await tx.leaveRequest.create({
        data: {
          id: ananyaPendingId,
          organizationId: orgId,
          employeeId: params.empAnanyaId,
          workplaceId: roasteryId,
          leaveTypeId: casualType.id,
          startDate: dDate(pendingDateIso),
          endDate: dDate(pendingDateIso),
          halfDaySession: "SECOND_HALF",
          totalHundredths: 50,
          countedDates: [
            {
              date: pendingDateIso,
              halfDaySession: "SECOND_HALF",
              hundredths: 50,
              shiftName: "Morning",
              crossesMidnight: false,
            },
          ],
          skippedDates: [],
          reason: "Dentist appointment in the afternoon",
          status: "PENDING",
        },
      });
    }

    // 7. Riya Patel: Approved afternoon half-day leave + worked morning partial shift (09:00–13:00 = 4h 00m, FINAL, no false flags!)
    const riyaLeaveId = "d7000000-0000-4000-8000-000000000003";
    const existingRiyaLeave = await tx.leaveRequest.findUnique({
      where: { id: riyaLeaveId },
    });
    if (!existingRiyaLeave) {
      await tx.leaveRequest.create({
        data: {
          id: riyaLeaveId,
          organizationId: orgId,
          employeeId: empRiya!.id,
          workplaceId: roasteryId,
          leaveTypeId: casualType.id,
          startDate: dDate(yesterdayIso),
          endDate: dDate(yesterdayIso),
          halfDaySession: "SECOND_HALF",
          totalHundredths: 50,
          countedDates: [
            {
              date: yesterdayIso,
              halfDaySession: "SECOND_HALF",
              hundredths: 50,
              shiftName: "Day Shift",
              crossesMidnight: false,
            },
          ],
          skippedDates: [],
          reason: "Afternoon family visit (paired with morning partial shift)",
          status: "APPROVED",
          reviewedByUserId: ownerUserId,
          reviewedAt: new Date(),
          decisionNote: "Approved half-day; morning shift covered.",
        },
      });
    }
    await tx.leaveLedgerEntry.upsert({
      where: {
        organizationId_employeeId_leaveTypeId_idempotencyKey: {
          organizationId: orgId,
          employeeId: empRiya!.id,
          leaveTypeId: casualType.id,
          idempotencyKey: `approve:${riyaLeaveId}`,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        employeeId: empRiya!.id,
        leaveTypeId: casualType.id,
        entryType: "LEAVE_APPROVED",
        deltaHundredths: -50,
        effectiveDate: dDate(yesterdayIso),
        leaveRequestId: riyaLeaveId,
        idempotencyKey: `approve:${riyaLeaveId}`,
        note: `Approved Casual Leave (Paid) (Afternoon) starting ${yesterdayIso}`,
        actorUserId: ownerUserId,
      },
      update: {},
    });

    // Riya's worked morning attendance session (09:00–13:00 IST on yesterday)
    const riyaPunch = await tx.attendancePunchEvent.findFirst({
      where: {
        organizationId: orgId,
        clientEventId: "demo-p7-riya-partial-in",
      },
      select: { sessionId: true },
    });
    if (!riyaPunch) {
      const sessId = randomUUID();
      const inId = randomUUID();
      const outId = randomUUID();
      const inAt = localDateTimeToUtc(yesterdayIso, "09:00", TIMEZONE);
      const outAt = localDateTimeToUtc(yesterdayIso, "13:00", TIMEZONE);

      await tx.attendanceSession.create({
        data: {
          id: sessId,
          organizationId: orgId,
          employeeId: empRiya!.id,
          workplaceId: roasteryId,
          workDate: dDate(yesterdayIso),
          timezone: TIMEZONE,
          policySnapshot: {
            breakHandlingMode: "FIXED_DEDUCTION",
            fixedBreakMinutes: 60,
            gracePeriodMinutes: 10,
            earlyGraceMinutes: 10,
            minimumFullDayMinutes: 480,
            overtimeThresholdMinutes: 480,
          },
          status: "CLOSED",
          clockInEventId: inId,
          clockInAt: inAt,
          clockOutEventId: outId,
          clockOutAt: outAt,
        },
      });
      await tx.attendancePunchEvent.createMany({
        data: [
          {
            id: inId,
            organizationId: orgId,
            sessionId: sessId,
            employeeId: empRiya!.id,
            clientEventId: "demo-p7-riya-partial-in",
            direction: "CLOCK_IN",
            method: "GEOFENCE",
            punchedAt: inAt,
            workDate: dDate(yesterdayIso),
            timezone: TIMEZONE,
            scheduledWorkplaceId: roasteryId,
            matchedWorkplaceId: roasteryId,
            locationStatus: "CAPTURED",
            accuracyMeters: 10,
            distanceMeters: 5,
            geofenceRadiusMeters: 50,
            maxAccuracyMeters: 50,
            geofenceDecision: "ACCEPTED_INSIDE",
            punchStatus: "RECORDED",
            decisionReason: "Morning partial shift clock-in inside Central Roastery.",
          },
          {
            id: outId,
            organizationId: orgId,
            sessionId: sessId,
            employeeId: empRiya!.id,
            clientEventId: "demo-p7-riya-partial-out",
            direction: "CLOCK_OUT",
            method: "GEOFENCE",
            punchedAt: outAt,
            workDate: dDate(yesterdayIso),
            timezone: TIMEZONE,
            scheduledWorkplaceId: roasteryId,
            matchedWorkplaceId: roasteryId,
            locationStatus: "CAPTURED",
            accuracyMeters: 10,
            distanceMeters: 6,
            geofenceRadiusMeters: 50,
            maxAccuracyMeters: 50,
            geofenceDecision: "ACCEPTED_INSIDE",
            punchStatus: "RECORDED",
            decisionReason: "Morning partial shift clock-out before approved afternoon leave.",
          },
        ],
      });
      await recalculateDailyRecordTx(tx, orgId, sessId);
    } else if (riyaPunch.sessionId) {
      await recalculateDailyRecordTx(tx, orgId, riyaPunch.sessionId);
    }

    // 8. Meera Iyer (Airport Kiosk): Pending request to verify Priya (Central Roastery) cannot view/review it
    const meeraPendingId = "d7000000-0000-4000-8000-000000000004";
    const existingMeera = await tx.leaveRequest.findUnique({
      where: { id: meeraPendingId },
    });
    if (!existingMeera) {
      await tx.leaveRequest.create({
        data: {
          id: meeraPendingId,
          organizationId: orgId,
          employeeId: params.empMeeraId,
          workplaceId: airportId,
          leaveTypeId: casualType.id,
          startDate: dDate(pendingDateIso),
          endDate: dDate(pendingDateIso),
          halfDaySession: "FULL_DAY",
          totalHundredths: 100,
          countedDates: [
            {
              date: pendingDateIso,
              halfDaySession: "FULL_DAY",
              hundredths: 100,
              shiftName: "Morning",
              crossesMidnight: false,
            },
          ],
          skippedDates: [],
          reason: "Airport Kiosk branch-scope verification request",
          status: "PENDING",
        },
      });
    }
  });
}
