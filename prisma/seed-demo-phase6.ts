/**
 * Repeatable Phase 6 demo scenarios for `staff_ops_demo`.
 *
 * Called from `prisma/seed-demo.ts` AFTER preflight DB/migration guards pass.
 * Preserves existing demo logins and uses `recalculateDailyRecordTx` so every
 * daily record reflects the real calculation engine.
 */

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { recalculateDailyRecordTx } from "../src/modules/attendance/hours-service";
import { addDaysIso, localDateTimeToUtc } from "../src/modules/rosters/time";
import { withTenantContext } from "../src/server/tenant";

const TIMEZONE = "Asia/Kolkata";

function dDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

async function seedScenarioSession(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    employeeId: string;
    workplaceId: string;
    workDate: string;
    clientTag: string;
    clockInLocal: string;
    clockOutLocal: string;
    crossesMidnight?: boolean;
    scheduledStartLocal: string;
    scheduledEndLocal: string;
    policy: {
      breakHandlingMode: "FIXED_DEDUCTION" | "ACTUAL_PUNCHES";
      fixedBreakMinutes: number;
      gracePeriodMinutes: number;
      earlyGraceMinutes: number;
      minimumFullDayMinutes: number;
      overtimeThresholdMinutes: number;
    };
    breaks?: Array<{
      startLocal: string;
      endLocal?: string;
      crossesMidnightStart?: boolean;
      crossesMidnightEnd?: boolean;
    }>;
    review?: {
      requestType: "BREAK_CORRECTION" | "OVERTIME_APPROVAL";
      requestedMinutes?: number;
      note: string;
    };
    shiftName: string;
    ownerUserId: string;
    rosterId: string;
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

  const endDateIso = params.crossesMidnight
    ? addDaysIso(params.workDate, 1)
    : params.workDate;
  const schedStart = localDateTimeToUtc(
    params.workDate,
    params.scheduledStartLocal,
    TIMEZONE,
  );
  const schedEnd = localDateTimeToUtc(
    endDateIso,
    params.scheduledEndLocal,
    TIMEZONE,
  );
  const inAt = localDateTimeToUtc(params.workDate, params.clockInLocal, TIMEZONE);
  const outAt = localDateTimeToUtc(endDateIso, params.clockOutLocal, TIMEZONE);

  // Attach to a real shift assignment revision for traceability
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
        crossesMidnight: Boolean(params.crossesMidnight),
        shiftName: params.shiftName,
        shiftType: params.crossesMidnight ? "OVERNIGHT" : "FIXED",
        startTimeLocal: params.scheduledStartLocal,
        endTimeLocal: params.scheduledEndLocal,
        resolvedPolicySnapshot: params.policy as unknown as Prisma.InputJsonValue,
      },
    });
    shiftRevId = createdRev.id;
  }

  const sessionId = randomUUID();
  const inEventId = randomUUID();
  const outEventId = randomUUID();
  const hasOpenBreak = (params.breaks ?? []).some((b) => !b.endLocal);

  await tx.attendanceSession.create({
    data: {
      id: sessionId,
      organizationId: params.organizationId,
      employeeId: params.employeeId,
      workplaceId: params.workplaceId,
      workDate: dDate(params.workDate),
      timezone: TIMEZONE,
      shiftAssignmentRevisionId: shiftRevId,
      policySnapshot: params.policy as unknown as Prisma.InputJsonValue,
      status: hasOpenBreak || params.review ? "NEEDS_REVIEW" : "CLOSED",
      clockInEventId: inEventId,
      clockInAt: inAt,
      clockOutEventId: outEventId,
      clockOutAt: outAt,
      hasPendingReview: hasOpenBreak || Boolean(params.review),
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
        resolvedPolicySnapshot: params.policy as unknown as Prisma.InputJsonValue,
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        distanceMeters: 5,
        geofenceRadiusMeters: 50,
        maxAccuracyMeters: 50,
        geofenceDecision: "ACCEPTED_INSIDE",
        punchStatus: "RECORDED",
        decisionReason: "Demo scenario recorded inside Central Roastery (50 m).",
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
        resolvedPolicySnapshot: params.policy as unknown as Prisma.InputJsonValue,
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 12,
        distanceMeters: 7,
        geofenceRadiusMeters: 50,
        maxAccuracyMeters: 50,
        geofenceDecision: "ACCEPTED_INSIDE",
        punchStatus: "RECORDED",
        decisionReason: "Demo scenario recorded inside Central Roastery (50 m).",
        isSimulatedLocation: true,
      },
    ],
  });

  if (params.breaks) {
    for (let i = 0; i < params.breaks.length; i += 1) {
      const b = params.breaks[i]!;
      const bStartDate = b.crossesMidnightStart
        ? addDaysIso(params.workDate, 1)
        : params.workDate;
      await tx.attendanceBreakEvent.create({
        data: {
          id: randomUUID(),
          organizationId: params.organizationId,
          sessionId,
          employeeId: params.employeeId,
          clientEventId: `${params.clientTag}-br-${i}-s`,
          eventType: "BREAK_START",
          occurredAt: localDateTimeToUtc(bStartDate, b.startLocal, TIMEZONE),
          workDate: dDate(params.workDate),
          timezone: TIMEZONE,
        },
      });
      if (b.endLocal) {
        const bEndDate = b.crossesMidnightEnd
          ? addDaysIso(params.workDate, 1)
          : params.workDate;
        await tx.attendanceBreakEvent.create({
          data: {
            id: randomUUID(),
            organizationId: params.organizationId,
            sessionId,
            employeeId: params.employeeId,
            clientEventId: `${params.clientTag}-br-${i}-e`,
            eventType: "BREAK_END",
            occurredAt: localDateTimeToUtc(bEndDate, b.endLocal, TIMEZONE),
            workDate: dDate(params.workDate),
            timezone: TIMEZONE,
          },
        });
      }
    }
  }

  if (params.review) {
    await tx.attendanceReviewRequest.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        workplaceId: params.workplaceId,
        sessionId,
        workDate: dDate(params.workDate),
        requestType: params.review.requestType,
        requestedMinutes: params.review.requestedMinutes ?? null,
        employeeNote: params.review.note,
        status: "PENDING",
      },
    });
  }

  await recalculateDailyRecordTx(tx, params.organizationId, sessionId);
  return sessionId;
}

export async function seedPhase6DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    ownerUserId: string;
    empAnanyaId: string;
    empVikramId: string;
    empKabirId: string;
    todayIso: string;
    barDeptId: string;
  },
) {
  await withTenantContext(prisma, params.orgId, async (tx) => {
    // Ensure Riya Patel (actual breaks employee) exists cleanly
    let empRiya = await tx.employee.findFirst({
      where: { organizationId: params.orgId, employeeCode: "BL-005" },
    });
    if (!empRiya) {
      empRiya = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeCode: "BL-005",
          fullName: "Riya Patel",
          email: "riya.demo@brightleaf.demo.local",
          employmentType: "FULL_TIME",
          primaryWorkplaceId: params.roasteryId,
          departmentId: params.barDeptId,
          joinDate: dDate("2026-02-01"),
        },
      });
    }

    const roster = await tx.roster.findFirst({
      where: {
        organizationId: params.orgId,
        workplaceId: params.roasteryId,
        status: "PUBLISHED",
      },
      orderBy: { startDate: "desc" },
    });
    if (!roster) return;

    const fixedPolicy = {
      breakHandlingMode: "FIXED_DEDUCTION" as const,
      fixedBreakMinutes: 60,
      gracePeriodMinutes: 10,
      earlyGraceMinutes: 10,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 480,
    };
    const actualPolicy = {
      breakHandlingMode: "ACTUAL_PUNCHES" as const,
      fixedBreakMinutes: 0,
      gracePeriodMinutes: 10,
      earlyGraceMinutes: 10,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 480,
    };

    // 1. 09:00-18:00 fixed 60m lunch -> 8h 00m net work (Ananya, 2 days ago)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: params.empAnanyaId,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -2),
      clientTag: "p6-fixed-8h",
      clockInLocal: "09:00",
      clockOutLocal: "18:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: fixedPolicy,
      shiftName: "Day (Fixed Lunch)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 2. 09:00-18:00 two actual breaks (15m + 30m = 45m) -> 8h 15m net work (Riya, 2 days ago)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: empRiya.id,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -2),
      clientTag: "p6-actual-8h15",
      clockInLocal: "09:00",
      clockOutLocal: "18:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: actualPolicy,
      breaks: [
        { startLocal: "11:00", endLocal: "11:15" },
        { startLocal: "13:30", endLocal: "14:00" },
      ],
      shiftName: "Day (Actual Breaks)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 3a. Arrival within grace (09:08 vs 09:00, 10m grace -> ON TIME)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: empRiya.id,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -3),
      clientTag: "p6-grace-ok",
      clockInLocal: "09:08",
      clockOutLocal: "18:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: fixedPolicy,
      shiftName: "Day (Within Grace)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 3b. Arrival beyond grace (09:12 -> Late 12m)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: params.empKabirId,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -3),
      clientTag: "p6-late-12",
      clockInLocal: "09:12",
      clockOutLocal: "18:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: fixedPolicy,
      shiftName: "Day (Late 12m)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 3c. Early departure (17:40 vs 18:00 -> Left 20m early)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: empRiya.id,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -4),
      clientTag: "p6-early-20",
      clockInLocal: "09:00",
      clockOutLocal: "17:40",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: fixedPolicy,
      shiftName: "Day (Early Exit)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 4. Overnight shift with break across midnight (22:00-06:00, break 01:30-02:00 -> 7h 30m net)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: params.empVikramId,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -2),
      clientTag: "p6-overnight-brk",
      clockInLocal: "22:00",
      clockOutLocal: "06:00",
      crossesMidnight: true,
      scheduledStartLocal: "22:00",
      scheduledEndLocal: "06:00",
      policy: actualPolicy,
      breaks: [
        {
          startLocal: "01:30",
          endLocal: "02:00",
          crossesMidnightStart: true,
          crossesMidnightEnd: true,
        },
      ],
      shiftName: "Night (Break Across Midnight)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 5. Unfinished break needing manager correction (Kabir, 2 days ago)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: params.empKabirId,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -2),
      clientTag: "p6-unclosed-brk",
      clockInLocal: "09:00",
      clockOutLocal: "18:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: actualPolicy,
      breaks: [{ startLocal: "15:10" }],
      review: {
        requestType: "BREAK_CORRECTION",
        requestedMinutes: 30,
        note: "Forgot to tap End break after returning from afternoon tea (30 min).",
      },
      shiftName: "Day (Unfinished Break)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });

    // 6. Pending overtime request (Ananya, 3 days ago: 09:00-20:00, 60m lunch -> 10h net, 2h potential OT)
    await seedScenarioSession(tx, {
      organizationId: params.orgId,
      employeeId: params.empAnanyaId,
      workplaceId: params.roasteryId,
      workDate: addDaysIso(params.todayIso, -3),
      clientTag: "p6-pending-ot",
      clockInLocal: "09:00",
      clockOutLocal: "20:00",
      scheduledStartLocal: "09:00",
      scheduledEndLocal: "18:00",
      policy: fixedPolicy,
      review: {
        requestType: "OVERTIME_APPROVAL",
        requestedMinutes: 120,
        note: "Stayed 2 extra hours to cover the evening catering rush.",
      },
      shiftName: "Day (Overtime Candidate)",
      ownerUserId: params.ownerUserId,
      rosterId: roster.id,
    });
  });
}
