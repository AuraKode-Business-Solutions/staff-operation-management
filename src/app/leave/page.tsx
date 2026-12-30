import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { LeaveClient } from "@/components/leave-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import {
  listLeaveBalancesForActor,
  listLeaveRequestsForActor,
  listLeaveTypes,
} from "@/modules/leave/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function LeavePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/leave");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const canReview = hasPermission(actor.role, "leave:review");
  const canConfig = hasPermission(actor.role, "leave:config");

  const prisma = getPrisma();
  const [leaveTypes, myBalanceData, myRequests, teamRequests, employees, capMap] =
    await Promise.all([
      listLeaveTypes(prisma, actor),
      listLeaveBalancesForActor(prisma, actor, { scope: "self" }),
      listLeaveRequestsForActor(prisma, actor, { scope: "self" }),
      canReview
        ? listLeaveRequestsForActor(prisma, actor, { scope: "team" })
        : Promise.resolve([]),
      canConfig ? listEmployeesForActor(prisma, actor) : Promise.resolve([]),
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
      <LeaveClient
        employeeLinked={myBalanceData.balances.length > 0}
        leaveEnabled={capMap.leave}
        canReview={canReview}
        canConfig={canConfig}
        todayIso={new Date().toISOString().slice(0, 10)}
        leaveTypes={leaveTypes.map((lt) => ({
          id: lt.id,
          code: lt.code,
          name: lt.name,
          isPaid: lt.isPaid,
          allowHalfDay: lt.allowHalfDay,
          maxCarryoverHundredths: lt.maxCarryoverHundredths,
          annualGrantHundredths: lt.annualGrantHundredths,
          monthlyAccrualHundredths: lt.monthlyAccrualHundredths,
          requiresApproval: lt.requiresApproval,
          color: lt.color,
          isActive: lt.isActive,
        }))}
        myBalances={myBalanceData.balances}
        myLedger={myBalanceData.ledger}
        myRequests={myRequests}
        teamRequests={teamRequests}
        employees={employees.map((e) => ({
          id: e.id,
          fullName: e.fullName,
          employeeCode: e.employeeCode,
        }))}
      />
    </AppShell>
  );
}
