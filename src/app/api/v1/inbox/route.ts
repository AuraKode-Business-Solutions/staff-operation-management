import { listDailyRecordsForActor } from "@/modules/attendance/hours-service";
import {
  listAttendanceHistoryForActor,
  listAttendanceReviewQueue,
} from "@/modules/attendance/service";
import { hasPermission } from "@/modules/auth/permissions";
import { getInboxSummaryForActor } from "@/modules/inbox/service";
import { listLeaveRequestsForActor } from "@/modules/leave/service";
import { requireSessionContext } from "@/server/auth-context";
import { handleCorsPreflight, withCorsHeaders } from "@/server/cors";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const actor = {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    };
    const prisma = getPrisma();
    const url = new URL(request.url);
    const summaryOnly = url.searchParams.get("summary") === "1";

    const summary = await getInboxSummaryForActor(prisma, actor);
    if (summaryOnly) {
      return withCorsHeaders(request, jsonOk(summary, correlationId));
    }

    const canReviewAttendance = hasPermission(actor.role, "attendance:review");
    const canReviewLeave = hasPermission(actor.role, "leave:review");

    const [attendanceRequests, dailyRecords, history, leaveRequests] =
      await Promise.all([
        canReviewAttendance
          ? listAttendanceReviewQueue(prisma, actor)
          : Promise.resolve([]),
        canReviewAttendance
          ? listDailyRecordsForActor(prisma, actor, { scope: "team" })
          : Promise.resolve([]),
        canReviewAttendance
          ? listAttendanceHistoryForActor(prisma, actor)
          : Promise.resolve([]),
        canReviewLeave
          ? listLeaveRequestsForActor(prisma, actor, { scope: "team" })
          : Promise.resolve([]),
      ]);

    const serializedAttendance = attendanceRequests.map((r) => ({
      id: r.id,
      requestType: r.requestType,
      workDate: r.workDate.toISOString().slice(0, 10),
      status: r.status,
      requestedMinutes: r.requestedMinutes,
      employeeNote: r.employeeNote,
      decisionNote: r.decisionNote,
      reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      isUnread:
        Boolean(summary.unreadByEntityKey[`attendance_review_request:${r.id}`]),
      employee: {
        employeeCode: r.employee.employeeCode,
        fullName: r.employee.fullName,
      },
      workplace: { name: r.workplace.name },
      punchEvent: r.punchEvent
        ? {
            direction: r.punchEvent.direction,
            punchedAt: r.punchEvent.punchedAt.toISOString(),
            locationStatus: r.punchEvent.locationStatus,
            distanceMeters: r.punchEvent.distanceMeters,
            accuracyMeters: r.punchEvent.accuracyMeters,
            geofenceRadiusMeters: r.punchEvent.geofenceRadiusMeters,
            geofenceDecision: r.punchEvent.geofenceDecision,
            punchStatus: r.punchEvent.punchStatus,
            decisionReason: r.punchEvent.decisionReason,
          }
        : null,
      reviewedBy: r.reviewedBy
        ? { displayName: r.reviewedBy.displayName }
        : null,
    }));

    const serializedLeave = leaveRequests.map((r) => ({
      id: r.id,
      startDate: r.startDate,
      endDate: r.endDate,
      halfDaySession: r.halfDaySession,
      totalHundredths: r.totalHundredths,
      reason: r.reason,
      status: r.status,
      decisionNote: r.decisionNote,
      cancelReason: r.cancelReason,
      reviewedAt: r.reviewedAt,
      employeeName: r.employeeName,
      employeeCode: r.employeeCode,
      workplaceName: r.workplaceName,
      leaveTypeName: r.leaveTypeName,
      isPaid: r.isPaid,
      reviewedByName: r.reviewedByName,
      balanceAvailableHundredths: r.balanceAvailableHundredths,
      isUnread: Boolean(summary.unreadByEntityKey[`leave_request:${r.id}`]),
    }));

    const serializedDaily = dailyRecords.map((d) => ({
      id: d.id,
      sessionId: d.sessionId,
      workDate: d.workDate.toISOString().slice(0, 10),
      employee: {
        fullName: d.employee.fullName,
        employeeCode: d.employee.employeeCode,
      },
      workplace: { name: d.workplace.name },
      shiftName: d.shiftRevision?.shiftName ?? null,
      crossesMidnight: d.shiftRevision?.crossesMidnight ?? false,
      breakHandlingMode: d.breakHandlingMode,
      presenceMinutes: d.presenceMinutes,
      actualBreakMinutes: d.actualBreakMinutes,
      fixedBreakMinutes: d.fixedBreakMinutes,
      deductedBreakMinutes: d.deductedBreakMinutes,
      netWorkingMinutes: d.netWorkingMinutes,
      isLate: d.isLate,
      lateMinutes: d.lateMinutes,
      isEarlyDeparture: d.isEarlyDeparture,
      earlyDepartureMinutes: d.earlyDepartureMinutes,
      isMinimumHoursShort: d.isMinimumHoursShort,
      potentialOvertimeMinutes: d.potentialOvertimeMinutes,
      approvedOvertimeMinutes: d.approvedOvertimeMinutes,
      hasUnclosedBreak: d.hasUnclosedBreak,
      isIncomplete: d.isIncomplete,
      status: d.status,
      exceptionReasons: Array.isArray(d.exceptionReasons)
        ? (d.exceptionReasons as string[])
        : [],
      payableRegularMinutes: d.payableRegularMinutes,
      payableOvertimeMinutes: d.payableOvertimeMinutes,
      adjustmentCount: d.session.adjustments.length,
    }));

    const serializedHistory = history.map((e) => ({
      id: e.id,
      direction: e.direction,
      punchedAt: e.punchedAt.toISOString(),
      workDate: e.workDate.toISOString().slice(0, 10),
      punchStatus: e.punchStatus,
      geofenceDecision: e.geofenceDecision,
      distanceMeters: e.distanceMeters,
      accuracyMeters: e.accuracyMeters,
      decisionReason: e.decisionReason,
      employee: {
        fullName: e.employee.fullName,
        employeeCode: e.employee.employeeCode,
      },
      scheduledWorkplace: e.scheduledWorkplace
        ? { name: e.scheduledWorkplace.name }
        : null,
      matchedWorkplace: e.matchedWorkplace
        ? { name: e.matchedWorkplace.name }
        : null,
    }));

    return withCorsHeaders(
      request,
      jsonOk(
        {
          ...summary,
          requests: serializedAttendance,
          leaveRequests: serializedLeave,
          dailyRecords: serializedDaily,
          history: serializedHistory,
        },
        correlationId,
      ),
    );
  } catch (err) {
    return withCorsHeaders(request, jsonError(err, correlationId));
  }
}
