import { redirect } from "next/navigation";
import { DesignDirectionB } from "@/components/design-direction-b";
import { loadOwnerOverview } from "@/modules/dashboard/load-owner-overview";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function DirectionBPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/design/direction-b");
  if (!ctx.activeMembership) redirect("/onboarding");

  const data = await loadOwnerOverview(getPrisma(), {
    organizationId: ctx.activeMembership.organizationId,
    organizationName: ctx.activeMembership.organizationName,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
    workplaceName: ctx.activeMembership.workplaceName,
  });

  return <DesignDirectionB data={data} />;
}
