import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { EmployeeDetailClient } from "@/components/employee-detail-client";
import { hasPermission } from "@/modules/auth/permissions";
import { getEmployeeByIdForActor } from "@/modules/directory/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) {
    redirect("/sign-in");
  }
  if (!ctx.activeMembership) {
    redirect("/onboarding");
  }

  const { id } = await params;
  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const employee = await getEmployeeByIdForActor(getPrisma(), actor, id);
  if (!employee) {
    // Returns 404 identically whether record does not exist, belongs to another org,
    // belongs to another branch (for a branch-scoped manager), or belongs to another employee.
    notFound();
  }
  const enabledCapabilities = await getEnabledCapabilityKeys(
    actor.organizationId,
  );

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <EmployeeDetailClient
        employee={{
          id: employee.id,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          email: employee.email,
          phone: employee.phone,
          jobTitle: employee.jobTitle,
          employmentType: employee.employmentType,
          status: employee.status,
          joinDate: employee.joinDate.toISOString().slice(0, 10),
          exitDate: employee.exitDate
            ? employee.exitDate.toISOString().slice(0, 10)
            : null,
          deactivatedAt: employee.deactivatedAt
            ? employee.deactivatedAt.toISOString()
            : null,
          deactivationReason: employee.deactivationReason,
          primaryWorkplace: employee.primaryWorkplace,
          department: employee.department,
          manager: employee.manager,
          userLinked: Boolean(employee.userId),
        }}
        canDeactivate={hasPermission(actor.role, "employee:deactivate")}
      />
    </AppShell>
  );
}
