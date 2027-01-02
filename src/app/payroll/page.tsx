import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PayrollClient } from "@/components/payroll-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import {
  listPayrollRunsForActor,
  listStatementsForActor,
} from "@/modules/payroll/runs-service";
import {
  listLedgerForActor,
  listPayRatesForActor,
  previewPayrollForActor,
} from "@/modules/payroll/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { withTenantContext } from "@/server/tenant";

export const dynamic = "force-dynamic";

export default async function PayrollPage(props: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/payroll");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { tab: initialTabParam } = await props.searchParams;

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const canPreview = hasPermission(actor.role, "payroll:preview");
  const canReadRates = hasPermission(actor.role, "payroll:rates:read");
  const canWriteRates = hasPermission(actor.role, "payroll:rates:write");
  const canWriteLedger = hasPermission(actor.role, "payroll:ledger:write");
  const canReadAllLedger = hasPermission(actor.role, "payroll:ledger:read:all");
  const canRunRead = hasPermission(actor.role, "payroll:run:read");
  // Managers, employees, and field reps who only have personal pay access land on /my-pay instead of a team workspace.
  if (!canRunRead) {
    redirect("/my-pay");
  }
  const canRunReview = hasPermission(actor.role, "payroll:run:review");
  const canRunApprove = hasPermission(actor.role, "payroll:run:approve");
  const canRunClose = hasPermission(actor.role, "payroll:run:close");
  const canExport = hasPermission(actor.role, "payroll:export");
  const canRecordPayment = hasPermission(actor.role, "payroll:payment:record");

  const now = new Date();
  const periodStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const periodEnd = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const prisma = getPrisma();
  const [
    capMap,
    initialPreview,
    rates,
    ledger,
    employees,
    runs,
    statements,
    workplaces,
  ] = await Promise.all([
    getCapabilityMap(prisma, actor.organizationId),
    canPreview
      ? previewPayrollForActor(prisma, actor, { periodStart, periodEnd })
      : Promise.resolve(null),
    canReadRates ? listPayRatesForActor(prisma, actor) : Promise.resolve([]),
    listLedgerForActor(prisma, actor),
    canReadAllLedger ? listEmployeesForActor(prisma, actor) : Promise.resolve([]),
    canRunRead ? listPayrollRunsForActor(prisma, actor) : Promise.resolve([]),
    listStatementsForActor(prisma, actor),
    canRunRead
      ? withTenantContext(prisma, actor.organizationId, (tx) =>
          tx.workplace.findMany({
            where: { organizationId: actor.organizationId, isActive: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          }),
        )
      : Promise.resolve([]),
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
      <PayrollClient
        payrollEnabled={capMap.payroll}
        initialTab={initialTabParam}
        canPreview={canPreview}
        canReadRates={canReadRates}
        canWriteRates={canWriteRates}
        canWriteLedger={canWriteLedger}
        canRunRead={canRunRead}
        canRunReview={canRunReview}
        canRunApprove={canRunApprove}
        canRunClose={canRunClose}
        canExport={canExport}
        canRecordPayment={canRecordPayment}
        initialPeriodStart={periodStart}
        initialPeriodEnd={periodEnd}
        initialPreview={initialPreview}
        initialRuns={runs}
        initialStatements={statements}
        workplaces={workplaces.map((w) => ({ id: w.id, name: w.name }))}
        initialRates={rates}
        initialLedger={ledger}
        employees={employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          workplaceName: e.primaryWorkplace.name,
        }))}
      />
    </AppShell>
  );
}
