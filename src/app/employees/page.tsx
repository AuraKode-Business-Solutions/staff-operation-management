import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { DirectoryClient } from "@/components/directory-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import {
  listDepartmentsForActor,
  listWorkplacesForActor,
} from "@/modules/organizations/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

export default async function EmployeesPage() {
  const ctx = await getSessionContext();
  if (!ctx) {
    redirect("/sign-in?next=/employees");
  }
  if (!ctx.activeMembership) {
    redirect("/onboarding");
  }

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [employees, workplaces, departments, enabledCapabilities] =
    await Promise.all([
      listEmployeesForActor(prisma, actor),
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
      <DirectoryClient
        role={actor.role}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          email: e.email,
          jobTitle: e.jobTitle,
          employmentType: e.employmentType,
          status: e.status,
          joinDate: e.joinDate.toISOString().slice(0, 10),
          primaryWorkplace: e.primaryWorkplace,
          department: e.department,
          manager: e.manager,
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
        canWrite={hasPermission(actor.role, "employee:write")}
        canExport={hasPermission(actor.role, "employee:export")}
        canImport={hasPermission(actor.role, "employee:import")}
      />
    </AppShell>
  );
}
