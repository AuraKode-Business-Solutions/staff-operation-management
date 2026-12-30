import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { AttendanceReviewClient } from "@/components/attendance-review-client";
import { listDailyRecordsForActor } from "@/modules/attendance/hours-service";
import {
  listAttendanceHistoryForActor,
  listAttendanceReviewQueue,
} from "@/modules/attendance/service";
import { hasPermission } from "@/modules/auth/permissions";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function AttendanceReviewPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/attendance/review");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  if (!hasPermission(actor.role, "attendance:review")) {
    redirect("/attendance");
  }

  const prisma = getPrisma();
  const [requests, dailyRecords, history, capMap] = await Promise.all([
    listAttendanceReviewQueue(prisma, actor),
    listDailyRecordsForActor(prisma, actor, { scope: "team" }),
    listAttendanceHistoryForActor(prisma, actor),
    getCapabilityMap(prisma, actor.organizationId),
  ]);

  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <AttendanceReviewClient
        requests={requests.map((r) => ({
          id: r.id,
          requestType: r.requestType,
          workDate: r.workDate.toISOString().slice(0, 10),
          status: r.status,
          requestedMinutes: r.requestedMinutes,
          employeeNote: r.employeeNote,
          decisionNote: r.decisionNote,
          reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
          employee: r.employee,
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
        }))}
        dailyRecords={dailyRecords.map((d) => ({
          id: d.id,
          sessionId: d.sessionId,
          workDate: d.workDate.toISOString().slice(0, 10),
          employee: d.employee,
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
        }))}
        history={history.map((e) => ({
          id: e.id,
          direction: e.direction,
          punchedAt: e.punchedAt.toISOString(),
          workDate: e.workDate.toISOString().slice(0, 10),
          punchStatus: e.punchStatus,
          geofenceDecision: e.geofenceDecision,
          distanceMeters: e.distanceMeters,
          accuracyMeters: e.accuracyMeters,
          decisionReason: e.decisionReason,
          employee: e.employee,
          scheduledWorkplace: e.scheduledWorkplace
            ? { name: e.scheduledWorkplace.name }
            : null,
          matchedWorkplace: e.matchedWorkplace
            ? { name: e.matchedWorkplace.name }
            : null,
        }))}
      />
    </AppShell>
  );
}
