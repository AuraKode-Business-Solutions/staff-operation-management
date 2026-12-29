import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { MyScheduleClient } from "@/components/my-schedule-client";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getMyPublishedSchedule } from "@/modules/rosters/service";
import { addDaysIso } from "@/modules/rosters/time";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function MySchedulePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/schedule");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const prisma = getPrisma();
  const [data, capMap] = await Promise.all([
    getMyPublishedSchedule(prisma, actor, {
      from: addDaysIso(todayIso, -7),
      to: addDaysIso(todayIso, 60),
    }),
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
      <MyScheduleClient
        employeeName={data.employee?.fullName ?? null}
        assignments={data.assignments.map((a) => ({
          id: a.id,
          shiftAssignmentId: a.shiftAssignmentId,
          workDate: a.workDate.toISOString().slice(0, 10),
          kind: a.kind,
          shiftName: a.shiftName,
          startTimeLocal: a.startTimeLocal,
          endTimeLocal: a.endTimeLocal,
          crossesMidnight: a.crossesMidnight,
          timezone: a.timezone,
          revisionNumber: a.revisionNumber,
          workplace: {
            name: a.workplace.name,
            code: a.workplace.code,
            timezone: a.workplace.timezone,
          },
          roster: { name: a.roster.name },
        }))}
        holidays={data.holidays.map((h) => ({
          id: h.id,
          holidayDate: h.holidayDate.toISOString().slice(0, 10),
          name: h.name,
        }))}
        swapCandidates={data.swapCandidates.map((c) => ({
          id: c.id,
          shiftAssignmentId: c.shiftAssignmentId,
          workDate: c.workDate.toISOString().slice(0, 10),
          shiftName: c.shiftName,
          startTimeLocal: c.startTimeLocal,
          endTimeLocal: c.endTimeLocal,
          employee: { id: c.employee.id, fullName: c.employee.fullName },
        }))}
        swaps={data.swaps.map((s) => ({
          id: s.id,
          status: s.status,
          reason: s.reason,
          requesterEmployee: { fullName: s.requesterEmployee.fullName },
          targetEmployee: { fullName: s.targetEmployee.fullName },
          requesterAssignment: {
            workDate: s.requesterAssignment.workDate.toISOString().slice(0, 10),
            shiftName: s.requesterAssignment.shiftName,
            startTimeLocal: s.requesterAssignment.startTimeLocal,
            endTimeLocal: s.requesterAssignment.endTimeLocal,
          },
          targetAssignment: {
            workDate: s.targetAssignment.workDate.toISOString().slice(0, 10),
            shiftName: s.targetAssignment.shiftName,
            startTimeLocal: s.targetAssignment.startTimeLocal,
            endTimeLocal: s.targetAssignment.endTimeLocal,
          },
        }))}
        notifications={data.notifications.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          status: n.status,
          createdAt: n.createdAt.toISOString(),
        }))}
        shiftsEnabled={capMap.shifts}
      />
    </AppShell>
  );
}
