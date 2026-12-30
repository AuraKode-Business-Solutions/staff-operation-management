/**
 * Phase 5 domain service: employee attendance clock-in/clock-out, server-side
 * shift/workplace/policy resolution, Haversine geofencing, idempotency with
 * transactional advisory locks, overnight clock-out attachment, and manager
 * review workflow preserving immutable original punch events.
 */

import { randomUUID } from "node:crypto";
import type {
  AttendanceMethod,
  AttendanceRequestType,
  LocationStatus,
  Prisma,
  PrismaClient,
  PunchDirection,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { notifyBranchReviewersTx } from "../inbox/service";
import { publishInboxChangeDeferred as publishInboxChange } from "../../server/realtime";
import { requireCapability } from "../organizations/capabilities";
import {
  resolveEffectivePolicy,
  type PolicyVersionRecord,
} from "../policies/resolver";
import {
  addDaysIso,
  isValidIsoDate,
  utcToLocalIsoDate,
} from "../rosters/time";
import { DEFAULT_GEOFENCE_RADIUS_METERS } from "../shared/vocabulary";
import { evaluateGeofenceDecision, type GeofenceCandidate } from "./geofence";
import { recalculateDailyRecordTx } from "./hours-service";
import { pairBreakEvents } from "./calculator";

export const submitPunchSchema = z.object({
  clientEventId: z.string().trim().min(6).max(120),
  direction: z.enum(["CLOCK_IN", "CLOCK_OUT"]),
  method: z.enum(["GEOFENCE", "REMOTE"]).default("GEOFENCE"),
  locationStatus: z
    .enum(["CAPTURED", "PERMISSION_DENIED", "UNAVAILABLE", "NOT_REQUESTED"])
    .default("CAPTURED"),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  accuracyMeters: z.number().min(0).max(10_000).optional().nullable(),
  isSimulatedLocation: z.boolean().default(false),
});

export const createReviewRequestSchema = z.object({
  requestType: z.enum([
    "MISSED_CLOCK_IN",
    "MISSED_CLOCK_OUT",
    "LOCATION_REVIEW",
    "UNSCHEDULED_PUNCH",
    "BREAK_CORRECTION",
    "OVERTIME_APPROVAL",
  ]),
  workDate: z.string().refine(isValidIsoDate, "Use YYYY-MM-DD date format."),
  requestedTimeUtc: z.string().datetime().optional().nullable(),
  requestedMinutes: z.number().int().min(0).max(720).optional().nullable(),
  punchEventId: z.string().uuid().optional().nullable(),
  sessionId: z.string().uuid().optional().nullable(),
  employeeNote: z.string().trim().min(3).max(500),
});

export const reviewAttendanceRequestSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  decisionNote: z.string().trim().min(2).max(500),
  approvedTimeUtc: z.string().datetime().optional().nullable(),
  approvedMinutes: z.number().int().min(0).max(720).optional().nullable(),
});

function dateToIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isoToDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function toPolicyVersionRecords(
  rows: Array<{
    id: string;
    organizationId: string;
    domain: "ATTENDANCE" | "LEAVE" | "PAYROLL";
    scopeType:
      | "ORGANIZATION"
      | "WORKPLACE"
      | "DEPARTMENT"
      | "EMPLOYEE"
      | "SHIFT_ASSIGNMENT";
    scopeId: string | null;
    name: string;
    version: number;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    effectiveFrom: Date;
    effectiveTo: Date | null;
    rules: Prisma.JsonValue;
  }>,
): PolicyVersionRecord[] {
  return rows.map((p) => ({
    id: p.id,
    organizationId: p.organizationId,
    domain: p.domain,
    scopeType: p.scopeType,
    scopeId: p.scopeId,
    name: p.name,
    version: p.version,
    status: p.status,
    effectiveFrom: dateToIso(p.effectiveFrom),
    effectiveTo: p.effectiveTo ? dateToIso(p.effectiveTo) : null,
    rules: (p.rules && typeof p.rules === "object" && !Array.isArray(p.rules)
      ? p.rules
      : {}) as Record<string, unknown>,
  }));
}

interface ResolvedShiftContext {
  workDate: string;
  timezone: string;
  isUnscheduled: boolean;
  isAmbiguous: boolean;
  shiftNote: string | null;
  scheduledWorkplace: {
    id: string;
    code: string;
    name: string;
    timezone: string;
    latitude: number | null;
    longitude: number | null;
    geofenceRadiusMeters: number;
    allowRemoteAttendance: boolean;
    permittedAttendanceMethods: AttendanceMethod[];
  };
  alternateWorkplaces: Array<{
    id: string;
    code: string;
    name: string;
    latitude: number | null;
    longitude: number | null;
    geofenceRadiusMeters: number;
  }>;
  shiftRevision: {
    id: string;
    rosterId: string;
    rosterName: string;
    revisionNumber: number;
    workDate: string;
    kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
    startAtUtc: Date | null;
    endAtUtc: Date | null;
    crossesMidnight: boolean;
    policyVersionId: string | null;
  } | null;
  resolvedPolicy: Record<string, unknown>;
  policyVersionId: string | null;
}

async function resolveContextTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employee: {
    id: string;
    primaryWorkplaceId: string;
    departmentId: string | null;
  },
  nowUtc: Date,
): Promise<ResolvedShiftContext> {
  const primaryWp = await tx.workplace.findFirst({
    where: { id: employee.primaryWorkplaceId, organizationId },
    select: {
      id: true,
      code: true,
      name: true,
      timezone: true,
      latitude: true,
      longitude: true,
      geofenceRadiusMeters: true,
      allowRemoteAttendance: true,
      permittedAttendanceMethods: true,
    },
  });
  if (!primaryWp) {
    throw new AppError("NOT_FOUND", "Primary workplace not found.");
  }

  const localToday = utcToLocalIsoDate(nowUtc, primaryWp.timezone);
  const localYesterday = addDaysIso(localToday, -1);

  // Pull current published roster revisions only (never drafts!)
  const publishedRosters = await tx.roster.findMany({
    where: {
      organizationId,
      status: "PUBLISHED",
      currentRevision: { gt: 0 },
    },
    select: { id: true, currentRevision: true },
  });

  const candidates =
    publishedRosters.length === 0
      ? []
      : await tx.shiftAssignmentRevision.findMany({
          where: {
            organizationId,
            employeeId: employee.id,
            workDate: { in: [isoToDate(localToday), isoToDate(localYesterday)] },
            OR: publishedRosters.map((r) => ({
              rosterId: r.id,
              revisionNumber: r.currentRevision,
            })),
          },
          include: {
            workplace: {
              select: {
                id: true,
                code: true,
                name: true,
                timezone: true,
                latitude: true,
                longitude: true,
                geofenceRadiusMeters: true,
                allowRemoteAttendance: true,
                permittedAttendanceMethods: true,
              },
            },
            roster: { select: { id: true, name: true } },
          },
          orderBy: { workDate: "desc" },
        });

  // 1. Check strict in-window matches (handles both regular & active overnight shifts!)
  const inWindow = candidates.filter(
    (c) =>
      c.kind === "SHIFT" &&
      c.startAtUtc &&
      c.endAtUtc &&
      nowUtc.getTime() >= c.startAtUtc.getTime() - 60 * 60_000 &&
      nowUtc.getTime() <= c.endAtUtc.getTime() + 60 * 60_000,
  );

  let chosen: (typeof candidates)[number] | undefined;
  let isAmbiguous = false;
  let shiftNote: string | null = null;

  if (inWindow.length > 1) {
    // Check if they are genuinely conflicting shifts
    isAmbiguous = true;
    chosen = inWindow[0];
    shiftNote =
      "More than one published shift could apply right now. Your punch will be saved for manager review.";
  } else if (inWindow.length === 1) {
    chosen = inWindow[0];
  } else {
    const todayMatches = candidates.filter(
      (c) => dateToIso(c.workDate) === localToday,
    );
    const todayShifts = todayMatches.filter((c) => c.kind === "SHIFT");
    if (todayShifts.length > 1) {
      isAmbiguous = true;
      chosen = todayShifts[0];
      shiftNote =
        "More than one shift is published for today. Your punch will be saved for manager review.";
    } else if (todayShifts.length === 1) {
      chosen = todayShifts[0];
    } else {
      chosen = todayMatches[0]; // e.g., WEEKLY_OFF
    }
  }

  const effectiveWp = chosen?.workplace ?? primaryWp;
  const workDate = chosen ? dateToIso(chosen.workDate) : localToday;
  const isUnscheduled = !chosen || chosen.kind !== "SHIFT";

  if (!chosen) {
    shiftNote =
      "No shift is published for you today. You can still punch in for manager review.";
  } else if (chosen.kind === "WEEKLY_OFF") {
    shiftNote =
      "Today is marked as your weekly day off. Any punch will be sent to your manager for review.";
  } else if (chosen.kind === "HOLIDAY") {
    shiftNote =
      "Today is marked as a holiday. Any punch will be sent to your manager for review.";
  }

  // Active authorized alternate workplaces on workDate
  const altRows = await tx.employeeAlternateWorkplace.findMany({
    where: {
      organizationId,
      employeeId: employee.id,
      isActive: true,
      AND: [
        {
          OR: [
            { effectiveFrom: null },
            { effectiveFrom: { lte: isoToDate(workDate) } },
          ],
        },
        {
          OR: [
            { effectiveTo: null },
            { effectiveTo: { gte: isoToDate(workDate) } },
          ],
        },
      ],
    },
    include: {
      workplace: {
        select: {
          id: true,
          code: true,
          name: true,
          latitude: true,
          longitude: true,
          geofenceRadiusMeters: true,
        },
      },
    },
  });

  const publishedPolicies = toPolicyVersionRecords(
    await tx.policyVersion.findMany({
      where: {
        organizationId,
        domain: "ATTENDANCE",
        status: "PUBLISHED",
      },
    }),
  );

  const explicitPolicy = chosen?.policyVersionId
    ? publishedPolicies.find((p) => p.id === chosen.policyVersionId)
    : undefined;

  const policyResult = resolveEffectivePolicy({
    domain: "ATTENDANCE",
    date: workDate,
    employeeId: employee.id,
    departmentId: employee.departmentId,
    workplaceId: effectiveWp.id,
    shiftAssignedPolicyId: explicitPolicy?.scopeId ?? null,
    policies: publishedPolicies,
  });

  const resolvedPolicy = explicitPolicy
    ? { ...policyResult.resolved, ...explicitPolicy.rules }
    : policyResult.resolved;

  const topPolicyId =
    explicitPolicy?.id ?? policyResult.matchedPolicies[0]?.id ?? null;

  return {
    workDate,
    timezone: effectiveWp.timezone,
    isUnscheduled,
    isAmbiguous,
    shiftNote,
    scheduledWorkplace: effectiveWp,
    alternateWorkplaces: altRows.map((r) => r.workplace),
    shiftRevision: chosen
      ? {
          id: chosen.id,
          rosterId: chosen.rosterId,
          rosterName: chosen.roster.name,
          revisionNumber: chosen.revisionNumber,
          workDate: dateToIso(chosen.workDate),
          kind: chosen.kind,
          shiftName: chosen.shiftName,
          startTimeLocal: chosen.startTimeLocal,
          endTimeLocal: chosen.endTimeLocal,
          startAtUtc: chosen.startAtUtc,
          endAtUtc: chosen.endAtUtc,
          crossesMidnight: chosen.crossesMidnight,
          policyVersionId: chosen.policyVersionId,
        }
      : null,
    resolvedPolicy,
    policyVersionId: topPolicyId,
  };
}

export async function getMyAttendanceState(
  prisma: PrismaClient,
  actor: ActorScope,
  nowUtc = new Date(),
) {
  assertPermission(actor.role, "attendance:read:self");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        primaryWorkplaceId: true,
        departmentId: true,
      },
    });
    if (!employee) {
      return {
        employee: null,
        context: null,
        openSession: null,
        todaySession: null,
        openBreak: null,
        dailyRecords: [],
        history: [],
        reviews: [],
      };
    }

    const context = await resolveContextTx(
      tx,
      actor.organizationId,
      employee,
      nowUtc,
    );

    const openSession = await tx.attendanceSession.findFirst({
      where: {
        organizationId: actor.organizationId,
        employeeId: employee.id,
        status: "OPEN",
      },
      include: {
        workplace: { select: { id: true, code: true, name: true } },
        shiftRevision: {
          select: {
            id: true,
            shiftName: true,
            startTimeLocal: true,
            endTimeLocal: true,
            crossesMidnight: true,
            workDate: true,
          },
        },
        breakEvents: { orderBy: { occurredAt: "asc" } },
      },
      orderBy: { clockInAt: "desc" },
    });

    const openBreakInfo = openSession
      ? pairBreakEvents(
          openSession.breakEvents.map((b) => ({
            id: b.id,
            eventType: b.eventType,
            occurredAt: b.occurredAt,
          })),
        )
      : null;

    const todaySession = openSession
      ? openSession
      : await tx.attendanceSession.findFirst({
          where: {
            organizationId: actor.organizationId,
            employeeId: employee.id,
            workDate: isoToDate(context.workDate),
          },
          include: {
            workplace: { select: { id: true, code: true, name: true } },
            shiftRevision: {
              select: {
                id: true,
                shiftName: true,
                startTimeLocal: true,
                endTimeLocal: true,
                crossesMidnight: true,
                workDate: true,
              },
            },
            breakEvents: { orderBy: { occurredAt: "asc" } },
          },
          orderBy: { createdAt: "desc" },
        });

    const [history, reviews, dailyRecords] = await Promise.all([
      tx.attendancePunchEvent.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        include: {
          matchedWorkplace: { select: { id: true, name: true, code: true } },
          scheduledWorkplace: { select: { id: true, name: true, code: true } },
        },
        orderBy: { punchedAt: "desc" },
        take: 30,
      }),
      tx.attendanceReviewRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        include: {
          reviewedBy: { select: { displayName: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      tx.attendanceDailyRecord.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        include: {
          workplace: { select: { id: true, name: true } },
          shiftRevision: {
            select: {
              shiftName: true,
              startTimeLocal: true,
              endTimeLocal: true,
              crossesMidnight: true,
            },
          },
        },
        orderBy: [{ workDate: "desc" }, { recalculatedAt: "desc" }],
        take: 14,
      }),
    ]);

    return {
      employee,
      context,
      openSession,
      todaySession,
      openBreak: openBreakInfo?.hasUnclosedBreak
        ? { startedAt: openBreakInfo.openBreakStartAt }
        : null,
      dailyRecords,
      history,
      reviews,
    };
  });
}

export async function submitEmployeePunch(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof submitPunchSchema>,
  correlationId?: string,
  nowUtc = new Date(),
) {
  assertPermission(actor.role, "attendance:punch:self");
  const data = submitPunchSchema.parse(input);

  if (data.method === "GEOFENCE") {
    await requireCapability(
      prisma,
      actor.organizationId,
      "geofence",
      "record a geofence attendance punch",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
      },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        primaryWorkplaceId: true,
        departmentId: true,
      },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your login is not linked to an active staff profile.",
      );
    }

    // Per-employee advisory transaction lock prevents concurrent double-tap race conditions.
    const lockKey = `att:${actor.organizationId}:${employee.id}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    // 1. Idempotency check: if clientEventId was already processed, return the exact original event!
    const existingEvent = await tx.attendancePunchEvent.findUnique({
      where: {
        organizationId_employeeId_clientEventId: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          clientEventId: data.clientEventId,
        },
      },
      include: {
        matchedWorkplace: { select: { id: true, name: true, code: true } },
        session: true,
      },
    });
    if (existingEvent) {
      return {
        deduplicated: true,
        event: existingEvent,
        session: existingEvent.session,
        nextAction:
          existingEvent.punchStatus === "RECORDED"
            ? "Already recorded — no duplicate punch was created."
            : existingEvent.punchStatus === "NEEDS_REVIEW"
              ? "Already submitted for manager review."
              : "This attempt was outside the check-in area. Move closer or request a review.",
      };
    }

    // 2. Resolve open session (supports overnight clock-out attached to original session!)
    const openSession = await tx.attendanceSession.findFirst({
      where: {
        organizationId: actor.organizationId,
        employeeId: employee.id,
        status: "OPEN",
      },
      include: {
        workplace: {
          select: {
            id: true,
            code: true,
            name: true,
            timezone: true,
            latitude: true,
            longitude: true,
            geofenceRadiusMeters: true,
            allowRemoteAttendance: true,
            permittedAttendanceMethods: true,
          },
        },
      },
      orderBy: { clockInAt: "desc" },
    });

    if (data.direction === "CLOCK_IN" && openSession) {
      throw new AppError(
        "CONFLICT",
        "You're already clocked in. Tap Clock out to finish your current shift.",
        { openSessionId: openSession.id, workDate: dateToIso(openSession.workDate) },
      );
    }

    if (data.direction === "CLOCK_OUT" && !openSession) {
      throw new AppError(
        "CONFLICT",
        "No open shift found to clock out of. Tap Clock in first or submit a missed clock-in request.",
      );
    }

    const context = await resolveContextTx(
      tx,
      actor.organizationId,
      employee,
      nowUtc,
    );

    // On clock-out, anchor workDate, workplace, and shift revision to the ORIGINAL open session
    // so a post-midnight overnight clock-out stays attached to yesterday's overnight session!
    const targetWorkplace =
      data.direction === "CLOCK_OUT" && openSession
        ? openSession.workplace
        : context.scheduledWorkplace;
    const workDateIso =
      data.direction === "CLOCK_OUT" && openSession
        ? dateToIso(openSession.workDate)
        : context.workDate;
    const timezone =
      data.direction === "CLOCK_OUT" && openSession
        ? openSession.timezone
        : context.timezone;
    const shiftRevisionId =
      data.direction === "CLOCK_OUT" && openSession
        ? openSession.shiftAssignmentRevisionId
        : (context.shiftRevision?.id ?? null);

    // 3. Evaluate geofence or remote approval
    const maxAcc =
      typeof context.resolvedPolicy.maxAcceptableAccuracyMeters === "number"
        ? context.resolvedPolicy.maxAcceptableAccuracyMeters
        : 50;

    let geoDecision;
    if (data.method === "REMOTE") {
      const allowedRemote =
        targetWorkplace.allowRemoteAttendance ||
        Boolean(context.resolvedPolicy.allowRemoteAttendance);
      if (!allowedRemote) {
        throw new AppError(
          "FORBIDDEN",
          `Remote attendance is not enabled for ${targetWorkplace.name}.`,
        );
      }
      geoDecision = {
        decision: "REMOTE_APPROVED" as const,
        punchStatus: "RECORDED" as const,
        matchedWorkplaceId: targetWorkplace.id,
        matchedWorkplaceName: targetWorkplace.name,
        distanceMeters: null,
        radiusMeters: targetWorkplace.geofenceRadiusMeters,
        maxAccuracyMeters: maxAcc,
        reason: `Remote punch recorded for ${targetWorkplace.name}.`,
        nextAction: "You're all set.",
      };
    } else {
      const candidates: GeofenceCandidate[] = [
        {
          id: targetWorkplace.id,
          name: targetWorkplace.name,
          code: targetWorkplace.code,
          isPrimaryScheduled: true,
          latitude: targetWorkplace.latitude,
          longitude: targetWorkplace.longitude,
          geofenceRadiusMeters:
            targetWorkplace.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS,
        },
        ...context.alternateWorkplaces
          .filter((a) => a.id !== targetWorkplace.id)
          .map((a) => ({
            id: a.id,
            name: a.name,
            code: a.code,
            isPrimaryScheduled: false,
            latitude: a.latitude,
            longitude: a.longitude,
            geofenceRadiusMeters:
              a.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS,
          })),
      ];

      geoDecision = evaluateGeofenceDecision({
        locationStatus: data.locationStatus as LocationStatus,
        latitude: data.latitude,
        longitude: data.longitude,
        accuracyMeters: data.accuracyMeters,
        maxAcceptableAccuracyMeters: maxAcc,
        candidates,
      });
    }

    // If shift context is ambiguous or unscheduled on CLOCK_IN, escalate RECORDED -> NEEDS_REVIEW
    let finalPunchStatus = geoDecision.punchStatus;
    let finalReason = geoDecision.reason;
    let finalNextAction = geoDecision.nextAction;

    if (
      data.direction === "CLOCK_IN" &&
      finalPunchStatus === "RECORDED" &&
      (context.isAmbiguous || context.isUnscheduled)
    ) {
      finalPunchStatus = "NEEDS_REVIEW";
      finalReason = `${geoDecision.reason} ${context.shiftNote ?? "No published shift matched today."}`;
      finalNextAction =
        "Your punch was saved and sent to your manager for review.";
    }

    // 4. Create or update AttendanceSession (ONLY for RECORDED or NEEDS_REVIEW; REJECTED never opens/closes a session!)
    let sessionId: string | null = openSession?.id ?? null;
    let updatedSession = openSession;

    const eventId = randomUUID();

    if (finalPunchStatus !== "REJECTED") {
      if (data.direction === "CLOCK_IN") {
        const createdSession = await tx.attendanceSession.create({
          data: {
            id: randomUUID(),
            organizationId: actor.organizationId,
            employeeId: employee.id,
            workplaceId: geoDecision.matchedWorkplaceId ?? targetWorkplace.id,
            workDate: isoToDate(workDateIso),
            timezone,
            shiftAssignmentRevisionId: shiftRevisionId,
            policyVersionId: context.policyVersionId,
            policySnapshot: context.resolvedPolicy as Prisma.InputJsonValue,
            status: "OPEN",
            clockInEventId: eventId,
            clockInAt: nowUtc,
            isUnscheduled: context.isUnscheduled,
            hasPendingReview: finalPunchStatus === "NEEDS_REVIEW",
          },
        });
        sessionId = createdSession.id;
        updatedSession = {
          ...createdSession,
          workplace: targetWorkplace,
        };
      } else if (openSession) {
        const closedSession = await tx.attendanceSession.update({
          where: { id: openSession.id },
          data: {
            status: finalPunchStatus === "NEEDS_REVIEW" ? "NEEDS_REVIEW" : "CLOSED",
            clockOutEventId: eventId,
            clockOutAt: nowUtc,
            hasPendingReview:
              openSession.hasPendingReview || finalPunchStatus === "NEEDS_REVIEW",
          },
        });
        sessionId = closedSession.id;
        updatedSession = {
          ...closedSession,
          workplace: openSession.workplace,
        };
      }
    }

    // 5. Append immutable original punch event
    const punchEvent = await tx.attendancePunchEvent.create({
      data: {
        id: eventId,
        organizationId: actor.organizationId,
        sessionId,
        employeeId: employee.id,
        clientEventId: data.clientEventId,
        direction: data.direction as PunchDirection,
        method: data.method as AttendanceMethod,
        punchedAt: nowUtc,
        workDate: isoToDate(workDateIso),
        timezone,
        scheduledWorkplaceId: targetWorkplace.id,
        matchedWorkplaceId: geoDecision.matchedWorkplaceId,
        shiftAssignmentRevisionId: shiftRevisionId,
        policyVersionId: context.policyVersionId,
        resolvedPolicySnapshot: context.resolvedPolicy as Prisma.InputJsonValue,
        locationStatus: data.locationStatus as LocationStatus,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        accuracyMeters: data.accuracyMeters ?? null,
        distanceMeters: geoDecision.distanceMeters,
        geofenceRadiusMeters: geoDecision.radiusMeters,
        maxAccuracyMeters: geoDecision.maxAccuracyMeters,
        geofenceDecision: geoDecision.decision,
        punchStatus: finalPunchStatus,
        decisionReason: finalReason,
        isSimulatedLocation: data.isSimulatedLocation,
      },
      include: {
        matchedWorkplace: { select: { id: true, name: true, code: true } },
      },
    });

    // 6. Auto-create manager review request when NEEDS_REVIEW
    if (finalPunchStatus === "NEEDS_REVIEW") {
      const reqType: AttendanceRequestType =
        data.direction === "CLOCK_IN" &&
        (context.isUnscheduled || context.isAmbiguous) &&
        geoDecision.punchStatus === "RECORDED"
          ? "UNSCHEDULED_PUNCH"
          : "LOCATION_REVIEW";

      await tx.attendanceReviewRequest.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          employeeId: employee.id,
          workplaceId: targetWorkplace.id,
          sessionId,
          punchEventId: punchEvent.id,
          workDate: isoToDate(workDateIso),
          requestType: reqType,
          requestedTimeUtc: nowUtc,
          employeeNote: finalReason,
          status: "PENDING",
        },
      });
    }

    // 7. Recalculate derived daily hours & flags atomically
    let dailyRecord = null;
    if (sessionId) {
      const recalc = await recalculateDailyRecordTx(
        tx,
        actor.organizationId,
        sessionId,
      );
      dailyRecord = recalc.record;
    }

    // Privacy invariant: keep raw GPS lat/lon OUT of general audit logs!
    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action:
        data.direction === "CLOCK_IN"
          ? "attendance.clock_in"
          : "attendance.clock_out",
      entityType: "attendance_punch_event",
      entityId: punchEvent.id,
      metadata: {
        direction: data.direction,
        method: data.method,
        punchStatus: finalPunchStatus,
        geofenceDecision: geoDecision.decision,
        locationStatus: data.locationStatus,
        workDate: workDateIso,
        workplaceId: geoDecision.matchedWorkplaceId ?? targetWorkplace.id,
        isUnscheduled: context.isUnscheduled,
      },
      correlationId,
    });

    return {
      deduplicated: false,
      event: punchEvent,
      session: updatedSession,
      dailyRecord,
      nextAction: finalNextAction,
    };
  });
}

export async function createAttendanceReviewRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createReviewRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "attendance:punch:self");
  const data = createReviewRequestSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      select: { id: true, fullName: true, primaryWorkplaceId: true },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your login is not linked to a staff profile.",
      );
    }

    const req = await tx.attendanceReviewRequest.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: employee.id,
        workplaceId: employee.primaryWorkplaceId,
        sessionId: data.sessionId ?? null,
        punchEventId: data.punchEventId ?? null,
        workDate: isoToDate(data.workDate),
        requestType: data.requestType as AttendanceRequestType,
        requestedTimeUtc: data.requestedTimeUtc
          ? new Date(data.requestedTimeUtc)
          : null,
        requestedMinutes: data.requestedMinutes ?? null,
        employeeNote: data.employeeNote,
        status: "PENDING",
      },
    });

    await notifyBranchReviewersTx(tx, {
      organizationId: actor.organizationId,
      workplaceId: employee.primaryWorkplaceId,
      employeeId: employee.id,
      excludeUserId: actor.userId,
      type: "ATTENDANCE_REVIEW_REQUESTED",
      title: `Attendance review from ${employee.fullName}`,
      body: `${data.requestType.replaceAll("_", " ").toLowerCase()} on ${data.workDate}.`,
      entityType: "attendance_review_request",
      entityId: req.id,
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "attendance.review_requested",
      entityType: "attendance_review_request",
      entityId: req.id,
      metadata: {
        requestType: req.requestType,
        workDate: data.workDate,
      },
      correlationId,
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: employee.primaryWorkplaceId,
      entityType: "attendance_review_request",
      entityId: req.id,
      action: "created",
    });

    return req;
  });
}

export async function listAttendanceReviewQueue(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "attendance:review");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.AttendanceReviewRequestWhereInput = {
      organizationId: actor.organizationId,
    };
    if (actor.role === "MANAGER") {
      if (!actor.workplaceId) return [];
      where.workplaceId = actor.workplaceId;
    }

    return tx.attendanceReviewRequest.findMany({
      where,
      include: {
        employee: {
          select: { id: true, employeeCode: true, fullName: true },
        },
        workplace: { select: { id: true, name: true, code: true } },
        punchEvent: {
          select: {
            id: true,
            direction: true,
            method: true,
            punchedAt: true,
            locationStatus: true,
            distanceMeters: true,
            accuracyMeters: true,
            geofenceRadiusMeters: true,
            geofenceDecision: true,
            punchStatus: true,
            decisionReason: true,
          },
        },
        reviewedBy: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
  });
}

export async function listAttendanceHistoryForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  filters?: { workplaceId?: string | null; employeeId?: string | null },
) {
  if (
    !hasPermission(actor.role, "attendance:read:all") &&
    !hasPermission(actor.role, "attendance:read:branch")
  ) {
    throw new AppError("FORBIDDEN", "Cannot view team attendance history.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.AttendancePunchEventWhereInput = {
      organizationId: actor.organizationId,
    };
    if (actor.role === "MANAGER") {
      if (!actor.workplaceId) return [];
      where.scheduledWorkplaceId = actor.workplaceId;
    } else if (filters?.workplaceId) {
      where.scheduledWorkplaceId = filters.workplaceId;
    }
    if (filters?.employeeId) {
      where.employeeId = filters.employeeId;
    }

    return tx.attendancePunchEvent.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        scheduledWorkplace: { select: { id: true, name: true, code: true } },
        matchedWorkplace: { select: { id: true, name: true, code: true } },
        reviews: {
          select: {
            id: true,
            status: true,
            decisionNote: true,
            reviewedAt: true,
            reviewedBy: { select: { displayName: true } },
          },
        },
      },
      orderBy: { punchedAt: "desc" },
      take: 100,
    });
  });
}

/**
 * Approves or rejects a review request WITHOUT mutating the original
 * `attendance_punch_events` row.
 */
export async function reviewAttendanceRequest(
  prisma: PrismaClient,
  actor: ActorScope,
  requestId: string,
  input: z.infer<typeof reviewAttendanceRequestSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "attendance:review");
  const data = reviewAttendanceRequestSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.attendanceReviewRequest.findUnique({
      where: { id: requestId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Attendance review request not found.");
    }
    if (actor.role === "MANAGER" && existing.workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only review attendance requests for your assigned branch.",
      );
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        "CONFLICT",
        `This request has already been ${existing.status.toLowerCase()}.`,
      );
    }

    const now = new Date();
    const updated = await tx.attendanceReviewRequest.update({
      where: { id: existing.id },
      data: {
        status: data.decision === "APPROVE" ? "APPROVED" : "REJECTED",
        reviewedByUserId: actor.userId,
        reviewedAt: now,
        decisionNote: data.decisionNote,
      },
      include: {
        employee: { select: { id: true, fullName: true, userId: true } },
        punchEvent: true,
      },
    });

    // Append approved adjustment & update derived session state WITHOUT overwriting original punch/break events.
    if (existing.sessionId) {
      if (data.decision === "APPROVE") {
        const effectiveTime = data.approvedTimeUtc
          ? new Date(data.approvedTimeUtc)
          : existing.requestedTimeUtc;
        const overrideMins =
          typeof data.approvedMinutes === "number"
            ? data.approvedMinutes
            : existing.requestedMinutes;

        if (existing.requestType === "MISSED_CLOCK_OUT" && effectiveTime) {
          await tx.attendanceAdjustment.create({
            data: {
              id: randomUUID(),
              organizationId: actor.organizationId,
              sessionId: existing.sessionId,
              employeeId: existing.employeeId,
              workDate: existing.workDate,
              reviewRequestId: existing.id,
              adjustmentType: "CLOCK_OUT_TIME",
              effectiveTimeUtc: effectiveTime,
              reason: data.decisionNote,
              approvedByUserId: actor.userId,
              approvedAt: now,
            },
          });
          await tx.attendanceSession.update({
            where: { id: existing.sessionId },
            data: { clockOutAt: effectiveTime, status: "CLOSED" },
          });
        } else if (existing.requestType === "MISSED_CLOCK_IN" && effectiveTime) {
          await tx.attendanceAdjustment.create({
            data: {
              id: randomUUID(),
              organizationId: actor.organizationId,
              sessionId: existing.sessionId,
              employeeId: existing.employeeId,
              workDate: existing.workDate,
              reviewRequestId: existing.id,
              adjustmentType: "CLOCK_IN_TIME",
              effectiveTimeUtc: effectiveTime,
              reason: data.decisionNote,
              approvedByUserId: actor.userId,
              approvedAt: now,
            },
          });
          await tx.attendanceSession.update({
            where: { id: existing.sessionId },
            data: { clockInAt: effectiveTime },
          });
        } else if (existing.requestType === "BREAK_CORRECTION") {
          if (typeof overrideMins === "number") {
            await tx.attendanceAdjustment.create({
              data: {
                id: randomUUID(),
                organizationId: actor.organizationId,
                sessionId: existing.sessionId,
                employeeId: existing.employeeId,
                workDate: existing.workDate,
                reviewRequestId: existing.id,
                adjustmentType: "BREAK_MINUTES_OVERRIDE",
                overrideMinutes: overrideMins,
                reason: data.decisionNote,
                approvedByUserId: actor.userId,
                approvedAt: now,
              },
            });
          } else if (effectiveTime) {
            await tx.attendanceAdjustment.create({
              data: {
                id: randomUUID(),
                organizationId: actor.organizationId,
                sessionId: existing.sessionId,
                employeeId: existing.employeeId,
                workDate: existing.workDate,
                reviewRequestId: existing.id,
                adjustmentType: "CLOSE_UNFINISHED_BREAK",
                effectiveTimeUtc: effectiveTime,
                reason: data.decisionNote,
                approvedByUserId: actor.userId,
                approvedAt: now,
              },
            });
          }
        } else if (
          existing.requestType === "OVERTIME_APPROVAL" &&
          typeof overrideMins === "number"
        ) {
          await tx.attendanceAdjustment.create({
            data: {
              id: randomUUID(),
              organizationId: actor.organizationId,
              sessionId: existing.sessionId,
              employeeId: existing.employeeId,
              workDate: existing.workDate,
              reviewRequestId: existing.id,
              adjustmentType: "OVERTIME_APPROVAL",
              overrideMinutes: overrideMins,
              reason: data.decisionNote,
              approvedByUserId: actor.userId,
              approvedAt: now,
            },
          });
        }
      }

      const remainingPending = await tx.attendanceReviewRequest.count({
        where: {
          organizationId: actor.organizationId,
          sessionId: existing.sessionId,
          status: "PENDING",
        },
      });
      const session = await tx.attendanceSession.findUnique({
        where: { id: existing.sessionId },
      });
      if (session) {
        await tx.attendanceSession.update({
          where: { id: session.id },
          data: {
            hasPendingReview: remainingPending > 0,
            status:
              data.decision === "APPROVE" &&
              session.status === "NEEDS_REVIEW" &&
              remainingPending === 0
                ? session.clockOutAt
                  ? "CLOSED"
                  : "OPEN"
                : session.status,
          },
        });
      }

      await recalculateDailyRecordTx(
        tx,
        actor.organizationId,
        existing.sessionId,
      );
    }

    // Mark unread notifications for this request as READ for the reviewer (and clear for all?)
    // Keep per-user unread strictly scoped: only mark the reviewer's own notifications read on decision.
    await tx.notification.updateMany({
      where: {
        organizationId: actor.organizationId,
        recipientUserId: actor.userId,
        entityType: "attendance_review_request",
        entityId: updated.id,
        status: "UNREAD",
      },
      data: { status: "READ", readAt: new Date() },
    });

    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: existing.workplaceId,
      entityType: "attendance_review_request",
      entityId: updated.id,
      action: data.decision === "APPROVE" ? "approved" : "rejected",
    });

    // Notify employee of the review outcome
    await tx.notification.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        recipientUserId: updated.employee.userId,
        employeeId: updated.employee.id,
        type:
          data.decision === "APPROVE"
            ? "ATTENDANCE_REVIEW_APPROVED"
            : "ATTENDANCE_REVIEW_REJECTED",
        title:
          data.decision === "APPROVE"
            ? "Attendance request approved"
            : "Attendance request declined",
        body: `Decision on ${dateToIso(existing.workDate)}: ${data.decisionNote}`,
        entityType: "attendance_review_request",
        entityId: updated.id,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action:
        data.decision === "APPROVE"
          ? "attendance.review_approved"
          : "attendance.review_rejected",
      entityType: "attendance_review_request",
      entityId: updated.id,
      metadata: {
        punchEventId: existing.punchEventId,
        requestType: existing.requestType,
        decision: data.decision,
        decisionNote: data.decisionNote,
      },
      correlationId,
    });

    return updated;
  });
}
