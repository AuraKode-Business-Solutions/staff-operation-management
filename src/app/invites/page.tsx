import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { InvitesClient } from "@/components/invites-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { listInvitesForActor } from "@/modules/invites/service";
import { listWorkplacesForActor } from "@/modules/organizations/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

export default async function InvitesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/invites");
  if (!ctx.activeMembership) redirect("/onboarding");
  if (!hasPermission(ctx.activeMembership.role, "invite:manage")) {
    redirect("/employees");
  }

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [invites, workplaces, employees, enabledCapabilities] =
    await Promise.all([
      listInvitesForActor(prisma, actor),
      listWorkplacesForActor(prisma, actor),
      listEmployeesForActor(prisma, actor),
      getEnabledCapabilityKeys(actor.organizationId),
    ]);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <InvitesClient
        callerRole={actor.role}
        invites={invites.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          status: i.status,
          expiresAt: i.expiresAt.toISOString(),
          workplace: i.workplace,
          employee: i.employee,
        }))}
        workplaces={workplaces.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
        }))}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
        }))}
      />
    </AppShell>
  );
}
