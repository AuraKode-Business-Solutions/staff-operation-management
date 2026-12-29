import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { SettingsClient } from "@/components/settings-client";
import { hasPermission } from "@/modules/auth/permissions";
import {
  getOrganizationDetails,
  listDepartmentsForActor,
  listWorkplacesForActor,
} from "@/modules/organizations/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/settings");
  if (!ctx.activeMembership) redirect("/onboarding");
  if (!hasPermission(ctx.activeMembership.role, "org:settings:read")) {
    redirect("/employees");
  }

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [details, workplaces, departments, enabledCapabilities] =
    await Promise.all([
      getOrganizationDetails(prisma, actor),
      listWorkplacesForActor(prisma, actor),
      listDepartmentsForActor(prisma, actor),
      getEnabledCapabilityKeys(actor.organizationId),
    ]);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <SettingsClient
        organization={{
          id: details.organization.id,
          name: details.organization.name,
          slug: details.organization.slug,
          industryTemplate: details.organization.industryTemplate,
          timezone: details.organization.timezone,
          currency: details.organization.currency,
        }}
        workplaces={workplaces.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          type: w.type,
        }))}
        departments={departments.map((d) => ({
          id: d.id,
          code: d.code,
          name: d.name,
        }))}
        capabilities={details.capabilities.map((c) => ({
          key: c.key,
          enabled: c.enabled,
        }))}
      />
    </AppShell>
  );
}
