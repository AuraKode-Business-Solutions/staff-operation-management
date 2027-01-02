import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { MyVisitsClient } from "@/components/my-visits-client";
import { listMyVisitsForActor } from "@/modules/field/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { utcToLocalIsoDate } from "@/modules/rosters/time";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function MyVisitsPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/visits");
  if (!ctx.activeMembership) redirect("/onboarding");

  const prisma = getPrisma();
  const [capMap, data] = await Promise.all([
    getCapabilityMap(prisma, ctx.activeMembership.organizationId),
    listMyVisitsForActor(prisma, {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    }),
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
      <MyVisitsClient
        linked={data.linked}
        fieldEnabled={capMap.field_sales}
        todayIso={todayIso}
        visits={data.visits}
      />
    </AppShell>
  );
}
