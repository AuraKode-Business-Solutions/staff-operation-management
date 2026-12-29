import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PoliciesClient } from "@/components/policies-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import {
  listDepartmentsForActor,
  listWorkplacesForActor,
} from "@/modules/organizations/service";
import { listPoliciesForActor } from "@/modules/policies/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function PoliciesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/policies");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [policies, workplaces, departments, employees, capMap] =
    await Promise.all([
      listPoliciesForActor(prisma, actor),
      listWorkplacesForActor(prisma, actor),
      listDepartmentsForActor(prisma, actor),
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
      <PoliciesClient
        policies={policies.map((p) => ({
          id: p.id,
          domain: p.domain,
          scopeType: p.scopeType,
          scopeId: p.scopeId,
          name: p.name,
          version: p.version,
          status: p.status,
          effectiveFrom: p.effectiveFrom.toISOString().slice(0, 10),
          effectiveTo: p.effectiveTo
            ? p.effectiveTo.toISOString().slice(0, 10)
            : null,
          rules: (p.rules as Record<string, unknown> | null) ?? {},
        }))}
        workplaces={workplaces.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
        }))}
        departments={departments.map((d) => ({
          id: d.id,
          code: d.code,
          name: d.name,
        }))}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
        }))}
        canWrite={hasPermission(actor.role, "policy:write")}
        canPublish={hasPermission(actor.role, "policy:publish")}
      />
    </AppShell>
  );
}
