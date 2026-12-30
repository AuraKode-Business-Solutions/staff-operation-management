/**
 * Phase 6 domain service: break punch events, deterministic daily record
 * recalculation, append-only approved adjustments (missed punch, break
 * correction, overtime approval), and payable time input exposure.
 */

import { randomUUID } from "node:crypto";
import type {
  BreakEventType,
  Prisma,
  PrismaClient,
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
import { requireCapability } from "../organizations/capabilities";
import type { BreakHandlingMode } from "../shared/vocabulary";
import {
  calculateDailyAttendance,
  pairBreakEvents,
} from "./calculator";

export const recordBreakSchema = z.object({
  clientEventId: z.string().trim().min(6).max(120),
  eventType: z.enum(["BREAK_START", "BREAK_END"]),
  note: z.string().trim().max(300).optional().nullable(),
});

function readPolicyNumber(
  snapshot: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const v = snapshot[key];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function readBreakMode(snapshot: Record<string, unknown>): BreakHandlingMode {
  const v = snapshot.breakHandlingMode;
  if (
    v === "FIXED_DEDUCTION" ||
    v === "ACTUAL_PUNCHES" ||
    v === "GREATER_OF_FIXED_OR_ACTUAL"
  ) {
    return v;
  }
  return "FIXED_DEDUCTION";
}

/**
 * Rebuilds the `attendance_daily_records` row for a single session from
 * immutable raw punch events, break events, and approved adjustments.
 * Safe and idempotent to call repeatedly after any punch, break, or correction.
 */
export async function recalculateDailyRecordTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  sessionId: string,
) {
  const session = await tx.attendanceSession.findUnique({
    where: { id: sessionId },
    include: {
      shiftRevision: {
        select: {
          id: true,
          startAtUtc: true,
          endAtUtc: true,
          shiftName: true,
          crossesMidnight: true,
        },
      },
      breakEvents: { orderBy: { occurredAt: "asc" } },
      adjustments: { orderBy: { approvedAt: "asc" } },
      reviews: {
        where: { status: "PENDING" },
        select: { id: true },
      },
    },
  });

  if (!session || session.organizationId !== organizationId) {
    throw new AppError("NOT_FOUND", "Attendance session not found.");
  }

  const snapshot =
    session.policySnapshot &&
    typeof session.policySnapshot === "object" &&
    !Array.isArray(session.policySnapshot)
      ? (session.policySnapshot as Record<string, unknown>)
      : {};

  const breakHandlingMode = readBreakMode(snapshot);
  const fixedBreakMinutes = readPolicyNumber(snapshot, "fixedBreakMinutes", 60);
  const gracePeriodMinutes = readPolicyNumber(snapshot, "gracePeriodMinutes", 10);
  const earlyGraceMinutes = readPolicyNumber(snapshot, "earlyGraceMinutes", 10);
  const minimumFullDayMinutes = readPolicyNumber(
    snapshot,
    "minimumFullDayMinutes",
    480,
  );
  const overtimeThresholdMinutes = readPolicyNumber(
    snapshot,
    "overtimeThresholdMinutes",
    480,
  );

  // Look up any APPROVED leave covering this work date (Phase 7 half-day reconciliation)
  const workDateIso = session.workDate.toISOString().slice(0, 10);
  const overlappingApprovedLeaves = await tx.leaveRequest.findMany({
    where: {
      organizationId,
      employeeId: session.employeeId,
      status: "APPROVED",
      startDate: { lte: session.workDate },
      endDate: { gte: session.workDate },
    },
    include: {
      leaveType: { select: { name: true, isPaid: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const matchingLeave = overlappingApprovedLeaves.find((lr) => {
    const counted = Array.isArray(lr.countedDates)
      ? (lr.countedDates as Array<{ date?: string }>)
      : [];
    return counted.some((c) => c.date === workDateIso);
  });

  const calc = calculateDailyAttendance({
    workDate: workDateIso,
    timezone: session.timezone,
    rawClockInAt: session.clockInAt,
    rawClockOutAt: session.clockOutAt,
    scheduledStartAtUtc: session.shiftRevision?.startAtUtc ?? null,
    scheduledEndAtUtc: session.shiftRevision?.endAtUtc ?? null,
    breakEvents: session.breakEvents.map((b) => ({
      id: b.id,
      eventType: b.eventType,
      occurredAt: b.occurredAt,
    })),
    adjustments: session.adjustments.map((a) => ({
      id: a.id,
      adjustmentType: a.adjustmentType,
      effectiveTimeUtc: a.effectiveTimeUtc,
      overrideMinutes: a.overrideMinutes,
      reason: a.reason,
    })),
    policy: {
      breakHandlingMode,
      fixedBreakMinutes,
      gracePeriodMinutes,
      earlyGraceMinutes,
      minimumFullDayMinutes,
      overtimeThresholdMinutes,
    },
    hasPendingReview: session.reviews.length > 0,
    shiftAssignmentRevisionId: session.shiftAssignmentRevisionId,
    policyVersionId: session.policyVersionId,
    isUnscheduled: session.isUnscheduled,
    approvedLeave: matchingLeave
      ? {
          leaveRequestId: matchingLeave.id,
          leaveTypeName: matchingLeave.leaveType.name,
          isPaid: matchingLeave.leaveType.isPaid,
          halfDaySession: matchingLeave.halfDaySession,
        }
      : null,
  });

  const now = new Date();
  const record = await tx.attendanceDailyRecord.upsert({
    where: {
      organizationId_sessionId: {
        organizationId,
        sessionId: session.id,
      },
    },
    create: {
      id: randomUUID(),
      organizationId,
      sessionId: session.id,
      employeeId: session.employeeId,
      workplaceId: session.workplaceId,
      workDate: session.workDate,
      timezone: session.timezone,
      shiftAssignmentRevisionId: session.shiftAssignmentRevisionId,
      policyVersionId: session.policyVersionId,
      breakHandlingMode: calc.breakHandlingMode,
      effectiveClockInAt: calc.effectiveClockInAt,
      effectiveClockOutAt: calc.effectiveClockOutAt,
      presenceMinutes: calc.presenceMinutes,
      actualBreakMinutes: calc.actualBreakMinutes,
      fixedBreakMinutes: calc.fixedBreakMinutes,
      deductedBreakMinutes: calc.deductedBreakMinutes,
      netWorkingMinutes: calc.netWorkingMinutes,
      gracePeriodMinutes,
      earlyGraceMinutes,
      isLate: calc.isLate,
      lateMinutes: calc.lateMinutes,
      isEarlyDeparture: calc.isEarlyDeparture,
      earlyDepartureMinutes: calc.earlyDepartureMinutes,
      minimumFullDayMinutes,
      isMinimumHoursShort: calc.isMinimumHoursShort,
      overtimeThresholdMinutes,
      potentialOvertimeMinutes: calc.potentialOvertimeMinutes,
      approvedOvertimeMinutes: calc.approvedOvertimeMinutes,
      hasUnclosedBreak: calc.hasUnclosedBreak,
      isIncomplete: calc.isIncomplete,
      status: calc.status,
      exceptionReasons: calc.exceptionReasons as Prisma.InputJsonValue,
      trace: {
        ...calc.trace,
        employeeStatusMessage: calc.employeeStatusMessage,
        shiftName: session.shiftRevision?.shiftName ?? null,
        crossesMidnight: session.shiftRevision?.crossesMidnight ?? false,
      } as Prisma.InputJsonValue,
      payableRegularMinutes: calc.payableRegularMinutes,
      payableOvertimeMinutes: calc.payableOvertimeMinutes,
      recalculatedAt: now,
    },
    update: {
      breakHandlingMode: calc.breakHandlingMode,
      effectiveClockInAt: calc.effectiveClockInAt,
      effectiveClockOutAt: calc.effectiveClockOutAt,
      presenceMinutes: calc.presenceMinutes,
      actualBreakMinutes: calc.actualBreakMinutes,
      fixedBreakMinutes: calc.fixedBreakMinutes,
      deductedBreakMinutes: calc.deductedBreakMinutes,
      netWorkingMinutes: calc.netWorkingMinutes,
      gracePeriodMinutes,
      earlyGraceMinutes,
      isLate: calc.isLate,
      lateMinutes: calc.lateMinutes,
      isEarlyDeparture: calc.isEarlyDeparture,
      earlyDepartureMinutes: calc.earlyDepartureMinutes,
      minimumFullDayMinutes,
      isMinimumHoursShort: calc.isMinimumHoursShort,
      overtimeThresholdMinutes,
      potentialOvertimeMinutes: calc.potentialOvertimeMinutes,
      approvedOvertimeMinutes: calc.approvedOvertimeMinutes,
      hasUnclosedBreak: calc.hasUnclosedBreak,
      isIncomplete: calc.isIncomplete,
      status: calc.status,
      exceptionReasons: calc.exceptionReasons as Prisma.InputJsonValue,
      trace: {
        ...calc.trace,
        employeeStatusMessage: calc.employeeStatusMessage,
        shiftName: session.shiftRevision?.shiftName ?? null,
        crossesMidnight: session.shiftRevision?.crossesMidnight ?? false,
      } as Prisma.InputJsonValue,
      payableRegularMinutes: calc.payableRegularMinutes,
      payableOvertimeMinutes: calc.payableOvertimeMinutes,
      recalculatedAt: now,
    },
  });

  // Sync hasPendingReview flag cleanly
  await tx.attendanceSession.update({
    where: { id: session.id },
    data: {
      hasPendingReview: session.reviews.length > 0 || calc.hasUnclosedBreak,
    },
  });

  return { record, calculation: calc };
}

export async function recordBreakEvent(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof recordBreakSchema>,
  correlationId?: string,
  nowUtc = new Date(),
) {
  assertPermission(actor.role, "attendance:punch:self");
  await requireCapability(
    prisma,
    actor.organizationId,
    "breaks",
    "record a break punch",
  );
  const data = recordBreakSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
      },
      select: { id: true },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your login is not linked to an active staff profile.",
      );
    }

    const lockKey = `att:${actor.organizationId}:${employee.id}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    // Idempotency check
    const existing = await tx.attendanceBreakEvent.findUnique({
      where: {
        organizationId_employeeId_clientEventId: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          clientEventId: data.clientEventId,
        },
      },
    });
    if (existing) {
      const { record } = await recalculateDailyRecordTx(
        tx,
        actor.organizationId,
        existing.sessionId,
      );
      return { deduplicated: true, breakEvent: existing, dailyRecord: record };
    }

    const openSession = await tx.attendanceSession.findFirst({
      where: {
        organizationId: actor.organizationId,
        employeeId: employee.id,
        status: "OPEN",
      },
      include: { breakEvents: { orderBy: { occurredAt: "asc" } } },
      orderBy: { clockInAt: "desc" },
    });
    if (!openSession) {
      throw new AppError(
        "CONFLICT",
        "Clock in first before starting or ending a break.",
      );
    }

    const snapshot =
      openSession.policySnapshot &&
      typeof openSession.policySnapshot === "object" &&
      !Array.isArray(openSession.policySnapshot)
        ? (openSession.policySnapshot as Record<string, unknown>)
        : {};
    const mode = readBreakMode(snapshot);
    if (mode === "FIXED_DEDUCTION") {
      throw new AppError(
        "CONFLICT",
        "Your shift uses a fixed lunch deduction automatically — no break punch is needed.",
      );
    }

    const paired = pairBreakEvents(
      openSession.breakEvents.map((b) => ({
        id: b.id,
        eventType: b.eventType,
        occurredAt: b.occurredAt,
      })),
    );

    if (data.eventType === "BREAK_START" && paired.hasUnclosedBreak) {
      throw new AppError(
        "CONFLICT",
        "You're already on a break. Tap End break when you return.",
      );
    }
    if (data.eventType === "BREAK_END" && !paired.hasUnclosedBreak) {
      throw new AppError(
        "CONFLICT",
        "You don't have an active break to end right now.",
      );
    }

    const created = await tx.attendanceBreakEvent.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        sessionId: openSession.id,
        employeeId: employee.id,
        clientEventId: data.clientEventId,
        eventType: data.eventType as BreakEventType,
        occurredAt: nowUtc,
        workDate: openSession.workDate,
        timezone: openSession.timezone,
        note: data.note ?? null,
      },
    });

    const { record } = await recalculateDailyRecordTx(
      tx,
      actor.organizationId,
      openSession.id,
    );

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action:
        data.eventType === "BREAK_START"
          ? "attendance.break_start"
          : "attendance.break_end",
      entityType: "attendance_break_event",
      entityId: created.id,
      metadata: {
        sessionId: openSession.id,
        workDate: openSession.workDate.toISOString().slice(0, 10),
      },
      correlationId,
    });

    return { deduplicated: false, breakEvent: created, dailyRecord: record };
  });
}

export async function listDailyRecordsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  params?: { scope?: "self" | "team"; workplaceId?: string | null },
) {
  const scope = params?.scope ?? "self";
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.AttendanceDailyRecordWhereInput = {
      organizationId: actor.organizationId,
    };

    if (scope === "team") {
      if (
        !hasPermission(actor.role, "attendance:read:all") &&
        !hasPermission(actor.role, "attendance:read:branch")
      ) {
        throw new AppError("FORBIDDEN", "Cannot view team daily attendance.");
      }
      if (actor.role === "MANAGER") {
        if (!actor.workplaceId) return [];
        where.workplaceId = actor.workplaceId;
      } else if (params?.workplaceId) {
        where.workplaceId = params.workplaceId;
      }
    } else {
      const emp = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!emp) return [];
      where.employeeId = emp.id;
    }

    return tx.attendanceDailyRecord.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        workplace: { select: { id: true, code: true, name: true } },
        shiftRevision: {
          select: {
            id: true,
            shiftName: true,
            startTimeLocal: true,
            endTimeLocal: true,
            crossesMidnight: true,
            revisionNumber: true,
          },
        },
        session: {
          include: {
            breakEvents: { orderBy: { occurredAt: "asc" } },
            adjustments: {
              include: { approvedBy: { select: { displayName: true } } },
              orderBy: { approvedAt: "desc" },
            },
          },
        },
      },
      orderBy: [{ workDate: "desc" }, { recalculatedAt: "desc" }],
      take: 60,
    });
  });
}

export async function getDailyRecordDetailForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  sessionId: string,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const record = await tx.attendanceDailyRecord.findUnique({
      where: {
        organizationId_sessionId: {
          organizationId: actor.organizationId,
          sessionId,
        },
      },
      include: {
        employee: {
          select: { id: true, userId: true, employeeCode: true, fullName: true },
        },
        workplace: { select: { id: true, code: true, name: true } },
        shiftRevision: true,
        session: {
          include: {
            punches: { orderBy: { punchedAt: "asc" } },
            breakEvents: { orderBy: { occurredAt: "asc" } },
            adjustments: {
              include: { approvedBy: { select: { displayName: true } } },
              orderBy: { approvedAt: "asc" },
            },
            reviews: {
              include: { reviewedBy: { select: { displayName: true } } },
              orderBy: { createdAt: "desc" },
            },
          },
        },
      },
    });
    if (!record) throw new AppError("NOT_FOUND", "Daily record not found.");

    const isSelf = record.employee.userId === actor.userId;
    if (!isSelf && !hasPermission(actor.role, "attendance:read:all")) {
      if (
        actor.role !== "MANAGER" ||
        actor.workplaceId !== record.workplaceId
      ) {
        throw new AppError("FORBIDDEN", "Cannot view this daily record.");
      }
    }

    return record;
  });
}

export async function recalculateSessionRecord(
  prisma: PrismaClient,
  actor: ActorScope,
  sessionId: string,
) {
  assertPermission(actor.role, "attendance:review");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const session = await tx.attendanceSession.findUnique({
      where: { id: sessionId },
      select: { id: true, organizationId: true, workplaceId: true },
    });
    if (!session || session.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Attendance session not found.");
    }
    if (actor.role === "MANAGER" && session.workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only recalculate records for your assigned branch.",
      );
    }
    return recalculateDailyRecordTx(tx, actor.organizationId, session.id);
  });
}

/**
 * Exposes finalized payable time inputs for future payroll phases (Phases 9–10).
 * Incomplete or unreviewed days are strictly excluded so uncertain totals never
 * leak into payroll.
 */
export async function getPayableTimeInputs(
  prisma: PrismaClient,
  actor: ActorScope,
  params?: { fromDate?: string; toDate?: string },
) {
  assertPermission(actor.role, "attendance:read:all");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.AttendanceDailyRecordWhereInput = {
      organizationId: actor.organizationId,
      status: "FINAL",
    };
    if (params?.fromDate || params?.toDate) {
      where.workDate = {
        ...(params.fromDate
          ? { gte: new Date(`${params.fromDate}T00:00:00.000Z`) }
          : {}),
        ...(params.toDate
          ? { lte: new Date(`${params.toDate}T00:00:00.000Z`) }
          : {}),
      };
    }

    const rows = await tx.attendanceDailyRecord.findMany({
      where,
      select: {
        id: true,
        sessionId: true,
        employeeId: true,
        workplaceId: true,
        workDate: true,
        timezone: true,
        shiftAssignmentRevisionId: true,
        policyVersionId: true,
        payableRegularMinutes: true,
        payableOvertimeMinutes: true,
        isLate: true,
        lateMinutes: true,
        isEarlyDeparture: true,
        earlyDepartureMinutes: true,
        isMinimumHoursShort: true,
        trace: true,
      },
      orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
    });

    const formatted = rows.map((r) => {
      const traceObj =
        r.trace && typeof r.trace === "object" && !Array.isArray(r.trace)
          ? (r.trace as Record<string, unknown>)
          : {};
      const approvedLeave =
        traceObj.approvedLeave &&
        typeof traceObj.approvedLeave === "object" &&
        !Array.isArray(traceObj.approvedLeave)
          ? (traceObj.approvedLeave as {
              leaveRequestId: string;
              leaveTypeName: string;
              isPaid: boolean;
              halfDaySession: "FULL_DAY" | "FIRST_HALF" | "SECOND_HALF";
            })
          : null;
      return {
        id: r.id,
        sessionId: r.sessionId,
        employeeId: r.employeeId,
        workplaceId: r.workplaceId,
        workDate: r.workDate,
        timezone: r.timezone,
        shiftAssignmentRevisionId: r.shiftAssignmentRevisionId,
        policyVersionId: r.policyVersionId,
        payableRegularMinutes: r.payableRegularMinutes,
        payableOvertimeMinutes: r.payableOvertimeMinutes,
        isLate: r.isLate,
        lateMinutes: r.lateMinutes,
        isEarlyDeparture: r.isEarlyDeparture,
        earlyDepartureMinutes: r.earlyDepartureMinutes,
        isMinimumHoursShort: r.isMinimumHoursShort,
        approvedLeave,
      };
    });

    // Also summarize approved leave requests in range separately (paid vs unpaid)
    const leaveWhere: Prisma.LeaveRequestWhereInput = {
      organizationId: actor.organizationId,
      status: "APPROVED",
    };
    if (params?.fromDate || params?.toDate) {
      leaveWhere.startDate = params?.toDate
        ? { lte: new Date(`${params.toDate}T00:00:00.000Z`) }
        : undefined;
      leaveWhere.endDate = params?.fromDate
        ? { gte: new Date(`${params.fromDate}T00:00:00.000Z`) }
        : undefined;
    }
    const approvedLeaveRows = await tx.leaveRequest.findMany({
      where: leaveWhere,
      select: {
        totalHundredths: true,
        leaveType: { select: { isPaid: true } },
      },
    });
    const paidLeaveHundredths = approvedLeaveRows
      .filter((l) => l.leaveType.isPaid)
      .reduce((s, l) => s + l.totalHundredths, 0);
    const unpaidLeaveHundredths = approvedLeaveRows
      .filter((l) => !l.leaveType.isPaid)
      .reduce((s, l) => s + l.totalHundredths, 0);

    return {
      finalizedCount: formatted.length,
      totalRegularMinutes: formatted.reduce(
        (sum, r) => sum + r.payableRegularMinutes,
        0,
      ),
      totalApprovedOvertimeMinutes: formatted.reduce(
        (sum, r) => sum + r.payableOvertimeMinutes,
        0,
      ),
      paidLeaveHundredths,
      unpaidLeaveHundredths,
      records: formatted,
    };
  });
}
