import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { MyPayClient } from "@/components/my-pay-client";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getMyPayForActor } from "@/modules/payroll/my-pay-service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function MyPayPage(props: {
  searchParams: Promise<{ period?: string }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/my-pay");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { period } = await props.searchParams;
  const prisma = getPrisma();
  const [capMap, data] = await Promise.all([
    getCapabilityMap(prisma, ctx.activeMembership.organizationId),
    getMyPayForActor(
      prisma,
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : undefined,
    ),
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
      <MyPayClient
        key={`${ctx.activeMembership.organizationId}:${data.linked ? data.period : "unlinked"}`}
        data={data}
      />
    </AppShell>
  );
}
