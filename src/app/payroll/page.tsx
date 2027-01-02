import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PayrollClient } from "@/components/payroll-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import {
  listLedgerForActor,
  listPayRatesForActor,
  previewPayrollForActor,
} from "@/modules/payroll/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function PayrollPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/payroll");
  if (!ctx.activeMembership) redirect("/onboarding");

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

  const now = new Date();
  const periodStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const periodEnd = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const prisma = getPrisma();
  const [capMap, initialPreview, rates, ledger, employees] = await Promise.all([
    getCapabilityMap(prisma, actor.organizationId),
    canPreview
      ? previewPayrollForActor(prisma, actor, { periodStart, periodEnd })
      : Promise.resolve(null),
    canReadRates ? listPayRatesForActor(prisma, actor) : Promise.resolve([]),
    listLedgerForActor(prisma, actor),
    canReadAllLedger ? listEmployeesForActor(prisma, actor) : Promise.resolve([]),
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
        canPreview={canPreview}
        canReadRates={canReadRates}
        canWriteRates={canWriteRates}
        canWriteLedger={canWriteLedger}
        initialPeriodStart={periodStart}
        initialPeriodEnd={periodEnd}
        initialPreview={initialPreview}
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
