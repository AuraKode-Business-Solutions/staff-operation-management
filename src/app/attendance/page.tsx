import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { AttendanceClient } from "@/components/attendance-client";
import { getMyAttendanceState } from "@/modules/attendance/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function AttendancePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/attendance");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [state, capMap] = await Promise.all([
    getMyAttendanceState(prisma, actor),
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
      <AttendanceClient
        employeeName={state.employee?.fullName ?? null}
        geofenceEnabled={capMap.geofence}
        workDate={state.context?.workDate ?? new Date().toISOString().slice(0, 10)}
        timezone={state.context?.timezone ?? "Asia/Kolkata"}
        isUnscheduled={state.context?.isUnscheduled ?? true}
        shiftNote={state.context?.shiftNote ?? null}
        scheduledWorkplace={state.context?.scheduledWorkplace ?? null}
        alternateWorkplaces={
          state.context?.alternateWorkplaces.map((a) => ({
            id: a.id,
            name: a.name,
            geofenceRadiusMeters: a.geofenceRadiusMeters,
          })) ?? []
        }
        shift={
          state.context?.shiftRevision
            ? {
                shiftName: state.context.shiftRevision.shiftName,
                startTimeLocal: state.context.shiftRevision.startTimeLocal,
                endTimeLocal: state.context.shiftRevision.endTimeLocal,
                crossesMidnight: state.context.shiftRevision.crossesMidnight,
                revisionNumber: state.context.shiftRevision.revisionNumber,
              }
            : null
        }
        openSession={
          state.openSession
            ? {
                id: state.openSession.id,
                workDate: state.openSession.workDate.toISOString().slice(0, 10),
                clockInAt: state.openSession.clockInAt
                  ? state.openSession.clockInAt.toISOString()
                  : null,
                workplaceName: state.openSession.workplace.name,
                shiftName: state.openSession.shiftRevision?.shiftName ?? null,
                crossesMidnight:
                  state.openSession.shiftRevision?.crossesMidnight ?? false,
              }
            : null
        }
        todaySessionStatus={state.todaySession?.status ?? null}
        history={state.history.map((h) => ({
          id: h.id,
          direction: h.direction,
          method: h.method,
          punchedAt: h.punchedAt.toISOString(),
          workDate: h.workDate.toISOString().slice(0, 10),
          locationStatus: h.locationStatus,
          distanceMeters: h.distanceMeters,
          accuracyMeters: h.accuracyMeters,
          geofenceRadiusMeters: h.geofenceRadiusMeters,
          geofenceDecision: h.geofenceDecision,
          punchStatus: h.punchStatus,
          decisionReason: h.decisionReason,
          matchedWorkplace: h.matchedWorkplace
            ? { name: h.matchedWorkplace.name }
            : null,
          scheduledWorkplace: h.scheduledWorkplace
            ? { name: h.scheduledWorkplace.name }
            : null,
        }))}
        reviews={state.reviews.map((r) => ({
          id: r.id,
          requestType: r.requestType,
          workDate: r.workDate.toISOString().slice(0, 10),
          status: r.status,
          employeeNote: r.employeeNote,
          decisionNote: r.decisionNote,
          reviewedBy: r.reviewedBy
            ? { displayName: r.reviewedBy.displayName }
            : null,
          createdAt: r.createdAt.toISOString(),
        }))}
      />
    </AppShell>
  );
}
