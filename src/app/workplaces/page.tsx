import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { WorkplacesClient } from "@/components/workplaces-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { listWorkplacesForActor } from "@/modules/organizations/service";
import { listAlternateWorkplacesForActor } from "@/modules/workplaces/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function WorkplacesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/workplaces");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [workplaces, alternates, employees, capMap] = await Promise.all([
    listWorkplacesForActor(prisma, actor),
    listAlternateWorkplacesForActor(prisma, actor),
    listEmployeesForActor(prisma, actor),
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
      <WorkplacesClient
        workplaces={workplaces.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          type: w.type,
          timezone: w.timezone,
          geofenceRadiusMeters: w.geofenceRadiusMeters,
          latitude: w.latitude,
          longitude: w.longitude,
          allowRemoteAttendance: w.allowRemoteAttendance,
          permittedAttendanceMethods: w.permittedAttendanceMethods,
          isActive: w.isActive,
        }))}
        alternates={alternates.map((a) => ({
          id: a.id,
          employee: a.employee,
          workplace: a.workplace,
          effectiveFrom: a.effectiveFrom
            ? a.effectiveFrom.toISOString().slice(0, 10)
            : null,
          effectiveTo: a.effectiveTo
            ? a.effectiveTo.toISOString().slice(0, 10)
            : null,
          reason: a.reason,
        }))}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
        }))}
        canEdit={hasPermission(actor.role, "branch:write")}
        canManageAlternates={hasPermission(
          actor.role,
          "workplace:alternate:manage",
        )}
        capabilities={capMap}
      />
    </AppShell>
  );
}
