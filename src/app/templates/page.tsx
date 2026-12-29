import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { TemplatesClient } from "@/components/templates-client";
import { hasPermission } from "@/modules/auth/permissions";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { STARTER_TEMPLATE_LIST } from "@/modules/templates/catalog";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/templates");
  if (!ctx.activeMembership) redirect("/onboarding");
  if (!hasPermission(ctx.activeMembership.role, "template:manage")) {
    redirect("/employees");
  }

  const capMap = await getCapabilityMap(
    getPrisma(),
    ctx.activeMembership.organizationId,
  );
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
      <TemplatesClient
        templates={STARTER_TEMPLATE_LIST.map((t) => ({
          key: t.key,
          label: t.label,
          description: t.description,
          defaultWorkplaceType: t.defaultWorkplaceType,
        }))}
        currentTemplate={ctx.activeMembership.industryTemplate}
      />
    </AppShell>
  );
}
