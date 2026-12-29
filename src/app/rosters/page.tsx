import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { RostersClient } from "@/components/rosters-client";
import { hasPermission } from "@/modules/auth/permissions";
import { listEmployeesForActor } from "@/modules/directory/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { listWorkplacesForActor } from "@/modules/organizations/service";
import { listPoliciesForActor } from "@/modules/policies/service";
import {
  listHolidaysForActor,
  listRostersForActor,
  listShiftTemplatesForActor,
  listSwapsForActor,
} from "@/modules/rosters/service";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function RostersPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/rosters");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  if (
    !hasPermission(actor.role, "roster:read:all") &&
    !hasPermission(actor.role, "roster:read:branch")
  ) {
    redirect("/schedule");
  }

  const prisma = getPrisma();
  const [branches, employees, policies, templates, holidays, rosters, swaps, capMap] =
    await Promise.all([
      listWorkplacesForActor(prisma, actor),
      listEmployeesForActor(prisma, actor),
      listPoliciesForActor(prisma, actor, { domain: "ATTENDANCE" }),
      listShiftTemplatesForActor(prisma, actor),
      listHolidaysForActor(prisma, actor),
      listRostersForActor(prisma, actor),
      listSwapsForActor(prisma, actor),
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
      <RostersClient
        branches={branches.map((b) => ({
          id: b.id,
          code: b.code,
          name: b.name,
          timezone: b.timezone,
        }))}
        employees={employees
          .filter((e) => e.status === "ACTIVE")
          .map((e) => ({
            id: e.id,
            employeeCode: e.employeeCode,
            fullName: e.fullName,
            primaryWorkplaceId: e.primaryWorkplaceId,
          }))}
        policies={policies
          .filter((p) => p.status === "PUBLISHED")
          .map((p) => ({
            id: p.id,
            name: p.name,
            version: p.version,
            status: p.status,
          }))}
        initialTemplates={templates.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          shiftType: t.shiftType,
          workplaceId: t.workplaceId,
          startTime: t.startTime,
          endTime: t.endTime,
          crossesMidnight: t.crossesMidnight,
          minimumHeadcount: t.minimumHeadcount,
          breakMinutes: t.breakMinutes,
          color: t.color,
          policyVersion: t.policyVersion
            ? {
                id: t.policyVersion.id,
                name: t.policyVersion.name,
                version: t.policyVersion.version,
              }
            : null,
        }))}
        initialHolidays={holidays.map((h) => ({
          id: h.id,
          workplaceId: h.workplaceId,
          holidayDate: h.holidayDate.toISOString().slice(0, 10),
          name: h.name,
          workplace: h.workplace
            ? { id: h.workplace.id, name: h.workplace.name }
            : null,
        }))}
        initialRosters={rosters.map((r) => ({
          id: r.id,
          workplaceId: r.workplaceId,
          name: r.name,
          startDate: r.startDate.toISOString().slice(0, 10),
          endDate: r.endDate.toISOString().slice(0, 10),
          timezone: r.timezone,
          status: r.status,
          currentRevision: r.currentRevision,
          hasUnpublishedChanges: r.hasUnpublishedChanges,
          workplace: r.workplace,
          _count: r._count,
        }))}
        initialSwaps={swaps.map((s) => ({
          id: s.id,
          status: s.status,
          reason: s.reason,
          decisionNote: s.decisionNote,
          workplace: { name: s.workplace.name },
          requesterEmployee: { fullName: s.requesterEmployee.fullName },
          targetEmployee: { fullName: s.targetEmployee.fullName },
          requesterAssignment: {
            workDate: s.requesterAssignment.workDate.toISOString().slice(0, 10),
            shiftName: s.requesterAssignment.shiftName,
            startTimeLocal: s.requesterAssignment.startTimeLocal,
            endTimeLocal: s.requesterAssignment.endTimeLocal,
            crossesMidnight: s.requesterAssignment.crossesMidnight,
          },
          targetAssignment: {
            workDate: s.targetAssignment.workDate.toISOString().slice(0, 10),
            shiftName: s.targetAssignment.shiftName,
            startTimeLocal: s.targetAssignment.startTimeLocal,
            endTimeLocal: s.targetAssignment.endTimeLocal,
            crossesMidnight: s.targetAssignment.crossesMidnight,
          },
          reviewedBy: s.reviewedBy
            ? { displayName: s.reviewedBy.displayName }
            : null,
        }))}
        canWrite={hasPermission(actor.role, "roster:write")}
        canReviewSwaps={hasPermission(actor.role, "swap:review")}
        canCreateOrgWide={
          actor.role === "OWNER" ||
          actor.role === "ADMIN" ||
          actor.role === "HR_PAYROLL"
        }
        shiftsEnabled={capMap.shifts}
      />
    </AppShell>
  );
}
