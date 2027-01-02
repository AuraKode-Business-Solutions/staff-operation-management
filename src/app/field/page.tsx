import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { FieldAdminClient } from "@/components/field-admin-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listFieldAdminData } from "@/modules/field/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { utcToLocalIsoDate } from "@/modules/rosters/time";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { withTenantContext } from "@/server/tenant";

export const dynamic = "force-dynamic";

export default async function FieldAdminPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/field");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  if (!hasPermission(actor.role, "field:manage")) {
    redirect("/visits");
  }

  const prisma = getPrisma();
  const [capMap, data, workplaces] = await Promise.all([
    getCapabilityMap(prisma, actor.organizationId),
    listFieldAdminData(prisma, actor),
    withTenantContext(prisma, actor.organizationId, (tx) =>
      tx.workplace.findMany({
        where: {
          organizationId: actor.organizationId,
          isActive: true,
          ...(hasPermission(actor.role, "field:read:all")
            ? {}
            : { id: actor.workplaceId ?? "00000000-0000-0000-0000-000000000000" }),
        },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
  ]);

  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);
  const todayIso = utcToLocalIsoDate(new Date(), ctx.activeMembership.timezone);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <FieldAdminClient
        fieldEnabled={capMap.field_sales}
        territories={data.territories}
        sites={data.sites}
        visits={data.visits}
        employees={data.employees}
        workplaces={workplaces}
        todayIso={todayIso}
      />
    </AppShell>
  );
}
