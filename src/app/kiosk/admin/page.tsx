import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { KioskAdminClient } from "@/components/kiosk-admin-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { listKioskDevicesForActor } from "@/modules/kiosk/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { listPosConfigForActor } from "@/modules/pos/service";
import { listWorkplacesForActor } from "@/modules/organizations/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function KioskAdminPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/kiosk/admin");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  if (!hasPermission(actor.role, "kiosk:manage")) {
    redirect("/attendance");
  }

  const prisma = getPrisma();
  const [kioskData, posData, workplaces, employees, capMap] = await Promise.all([
    listKioskDevicesForActor(prisma, actor),
    listPosConfigForActor(prisma, actor),
    listWorkplacesForActor(prisma, actor),
    listEmployeesForActor(prisma, actor),
    getCapabilityMap(prisma, actor.organizationId),
  ]);

  const scopedWorkplaces =
    actor.role === "MANAGER" && actor.workplaceId
      ? workplaces.filter((w) => w.id === actor.workplaceId)
      : workplaces;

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
      <KioskAdminClient
        kioskEnabled={capMap.kiosk}
        devices={kioskData.devices.map((d) => ({
          id: d.id,
          deviceCode: d.deviceCode,
          label: d.label,
          status: d.status,
          workplaceName: d.workplace.name,
          pairedAt: d.pairedAt?.toISOString() ?? null,
          lastHeartbeatAt: d.lastHeartbeatAt?.toISOString() ?? null,
          revokedAt: d.revokedAt?.toISOString() ?? null,
          revokedByName: d.revokedBy?.displayName ?? null,
          revokedReason: d.revokedReason,
        }))}
        credentials={kioskData.credentials}
        workplaces={scopedWorkplaces.map((w) => ({
          id: w.id,
          name: w.name,
          code: w.code,
        }))}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
        }))}
        posConfig={posData}
      />
    </AppShell>
  );
}
