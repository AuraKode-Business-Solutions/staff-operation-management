import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  OwnerDashboardClient,
  type ApprovalDrawerItem,
  type BranchCoverageRow,
  type LiveShiftRow,
  type UpcomingDayRow,
} from "@/components/owner-dashboard-client";
import {
  ActionLink,
  EditorialPanel,
  StatusTag,
} from "@/components/editorial-ui";
import {
  IconArrowRight,
  IconCalendar,
  IconClock,
  IconSun,
  IconUsers,
} from "@/components/icons";
import { WideWorkspace, WorkspaceHeader } from "@/components/workspace-layout";
import {
  formatHalfDayLabel,
  formatLeaveDays,
} from "@/modules/leave/calculator";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { withTenantContext } from "@/server/tenant";

export const dynamic = "force-dynamic";

const REVIEW_TYPE_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "missed clock-in",
  MISSED_CLOCK_OUT: "missed clock-out",
  LOCATION_REVIEW: "location check",
  UNSCHEDULED_PUNCH: "unscheduled punch",
  BREAK_CORRECTION: "break fix",
  OVERTIME_APPROVAL: "overtime request",
};

const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: "Awaiting approval",
  APPROVED: "Approved",
  REJECTED: "Declined",
  WITHDRAWN: "Withdrawn",
  CANCEL_REQUESTED: "Cancellation pending",
  CANCELLED: "Cancelled",
};

function addDaysIso(baseIso: string, delta: number): string {
  const d = new Date(`${baseIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export default async function RoleHomePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/home");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { organizationId, role, workplaceId, organizationName, workplaceName } =
    ctx.activeMembership;
  const prisma = getPrisma();
  const isManager = role === "MANAGER";
  const isEmployeeOnly = role === "EMPLOYEE" || role === "FIELD_REP";

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayDate = new Date(`${todayIso}T00:00:00.000Z`);
  const nextWeekDate = new Date(`${addDaysIso(todayIso, 6)}T00:00:00.000Z`);
  const readableDate = todayDate.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const capMap = await getCapabilityMap(prisma, organizationId);
  const payload = await withTenantContext(prisma, organizationId, async (tx) => {
      const wpFilter = isManager && workplaceId ? { workplaceId } : {};
      const empWpFilter =
        isManager && workplaceId ? { primaryWorkplaceId: workplaceId } : {};

      const [
        workplaces,
        staffCount,
        openSessionsToday,
        todayAssignments,
        upcomingAssignments,
        upcomingHolidays,
        approvedLeavesWindow,
        leaveRequests,
        attendanceReviews,
        pendingInvites,
        publishedRosterCount,
        policyCount,
        kioskCount,
        openEmployeeSession,
        ledgerAgg,
      ] = await Promise.all([
        tx.workplace.findMany({
          where: {
            organizationId,
            isActive: true,
            ...(isManager && workplaceId ? { id: workplaceId } : {}),
          },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            code: true,
            timezone: true,
            geofenceRadiusMeters: true,
          },
        }),
        tx.employee.count({
          where: { organizationId, status: "ACTIVE", ...empWpFilter },
        }),
        tx.attendanceSession.findMany({
          where: {
            organizationId,
            workDate: todayDate,
            ...wpFilter,
          },
          select: {
            id: true,
            employeeId: true,
            workplaceId: true,
            status: true,
            clockInAt: true,
            employee: { select: { fullName: true, employeeCode: true } },
            workplace: { select: { name: true } },
            breakEvents: {
              orderBy: { occurredAt: "desc" },
              take: 1,
              select: { id: true, eventType: true, occurredAt: true },
            },
          },
        }),
        tx.shiftAssignment.findMany({
          where: {
            organizationId,
            workDate: todayDate,
            roster: { status: "PUBLISHED" },
            ...wpFilter,
          },
          select: {
            id: true,
            employeeId: true,
            workplaceId: true,
            kind: true,
            shiftName: true,
            startTimeLocal: true,
            endTimeLocal: true,
            crossesMidnight: true,
            employee: { select: { fullName: true, employeeCode: true } },
            workplace: { select: { name: true } },
          },
        }),
        tx.shiftAssignment.findMany({
          where: {
            organizationId,
            workDate: { gte: todayDate, lte: nextWeekDate },
            roster: { status: "PUBLISHED" },
            ...wpFilter,
          },
          select: {
            workDate: true,
            workplaceId: true,
            kind: true,
            shiftName: true,
            employeeId: true,
            employee: { select: { fullName: true } },
            workplace: { select: { name: true } },
            shiftTemplate: { select: { minimumHeadcount: true } },
          },
        }),
        tx.branchHoliday.findMany({
          where: {
            organizationId,
            holidayDate: { gte: todayDate, lte: nextWeekDate },
          },
          select: { holidayDate: true, workplaceId: true, name: true },
        }),
        tx.leaveRequest.findMany({
          where: {
            organizationId,
            status: "APPROVED",
            startDate: { lte: nextWeekDate },
            endDate: { gte: todayDate },
            ...wpFilter,
          },
          select: {
            employeeId: true,
            workplaceId: true,
            startDate: true,
            endDate: true,
            employee: { select: { fullName: true } },
          },
        }),
        tx.leaveRequest.findMany({
          where: { organizationId, ...wpFilter },
          orderBy: [{ createdAt: "desc" }],
          take: 10,
          select: {
            id: true,
            employeeId: true,
            workplaceId: true,
            leaveTypeId: true,
            status: true,
            startDate: true,
            endDate: true,
            halfDaySession: true,
            totalHundredths: true,
            reason: true,
            decisionNote: true,
            employee: { select: { fullName: true, employeeCode: true } },
            workplace: { select: { name: true } },
            leaveType: { select: { name: true, isPaid: true } },
            reviewedBy: { select: { displayName: true } },
          },
        }),
        tx.attendanceReviewRequest.findMany({
          where: { organizationId, ...wpFilter },
          orderBy: [{ createdAt: "desc" }],
          take: 8,
          select: {
            id: true,
            employeeId: true,
            workplaceId: true,
            requestType: true,
            workDate: true,
            status: true,
            requestedMinutes: true,
            employeeNote: true,
            decisionNote: true,
            employee: { select: { fullName: true, employeeCode: true } },
            workplace: { select: { name: true } },
            reviewedBy: { select: { displayName: true } },
            punchEvent: {
              select: {
                direction: true,
                punchedAt: true,
                distanceMeters: true,
                accuracyMeters: true,
              },
            },
          },
        }),
        tx.organizationInvite.count({
          where: { organizationId, status: "PENDING" },
        }),
        tx.roster.count({
          where: { organizationId, status: "PUBLISHED", ...wpFilter },
        }),
        tx.policyVersion.count({
          where: { organizationId, status: "PUBLISHED" },
        }),
        tx.deviceRegistration.count({
          where: { organizationId, status: { not: "REVOKED" }, ...wpFilter },
        }),
        tx.attendanceSession.findFirst({
          where: {
            organizationId,
            status: "OPEN",
            employee: { userId: ctx.userId },
          },
          select: {
            id: true,
            workDate: true,
            clockInAt: true,
            workplace: { select: { name: true } },
          },
        }),
        tx.leaveLedgerEntry.groupBy({
          by: ["employeeId", "leaveTypeId"],
          where: { organizationId },
          _sum: { deltaHundredths: true },
        }),
      ]);

      // Build balance lookup
      const balanceMap = new Map<string, number>();
      for (const row of ledgerAgg) {
        balanceMap.set(
          `${row.employeeId}::${row.leaveTypeId}`,
          row._sum.deltaHundredths ?? 0,
        );
      }

      // Build Live Shift Board rows (merge published shifts + live sessions + approved leave)
      const sessionByEmp = new Map(openSessionsToday.map((s) => [s.employeeId, s]));
      const leaveTodayByEmp = new Set(
        approvedLeavesWindow
          .filter(
            (l) =>
              l.startDate.toISOString().slice(0, 10) <= todayIso &&
              l.endDate.toISOString().slice(0, 10) >= todayIso,
          )
          .map((l) => l.employeeId),
      );

      const liveShifts: LiveShiftRow[] = [];
      const seenEmpIds = new Set<string>();

      const isSessionOnBreak = (s?: { breakEvents: Array<{ eventType: string }> }) =>
        Boolean(s && s.breakEvents[0]?.eventType === "BREAK_START");

      for (const a of todayAssignments) {
        if (a.kind !== "SHIFT") continue;
        seenEmpIds.add(a.employeeId);
        const sess = sessionByEmp.get(a.employeeId);
        const onLeave = leaveTodayByEmp.has(a.employeeId);
        const onBreak = isSessionOnBreak(sess);
        const status: LiveShiftRow["status"] = onBreak
          ? "ON_BREAK"
          : sess?.status === "OPEN"
            ? "WORKING"
            : sess?.status === "CLOSED"
              ? "DONE"
              : onLeave
                ? "ON_LEAVE"
                : "EXPECTED";

        liveShifts.push({
          id: a.id,
          employeeName: a.employee.fullName,
          employeeCode: a.employee.employeeCode,
          workplaceId: a.workplaceId,
          workplaceName: a.workplace.name,
          shiftName: a.shiftName ?? "Scheduled shift",
          startTimeLocal: a.startTimeLocal,
          endTimeLocal: a.endTimeLocal,
          crossesMidnight: a.crossesMidnight,
          status,
          statusDetail:
            status === "ON_BREAK"
              ? "Break active"
              : status === "WORKING"
                ? "Clocked in"
                : status === "ON_LEAVE"
                  ? "Approved leave"
                  : status === "DONE"
                    ? "Shift finished"
                    : "Upcoming today",
          clockInLabel: sess?.clockInAt
            ? sess.clockInAt.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : null,
        });
      }

      // Include any active/open session whose employee wasn't in today's published shift list
      for (const sess of openSessionsToday) {
        if (seenEmpIds.has(sess.employeeId)) continue;
        const onBreak = isSessionOnBreak(sess);
        liveShifts.push({
          id: `sess-${sess.id}`,
          employeeName: sess.employee.fullName,
          employeeCode: sess.employee.employeeCode,
          workplaceId: sess.workplaceId,
          workplaceName: sess.workplace.name,
          shiftName: "Walk-in / unscheduled",
          startTimeLocal: null,
          endTimeLocal: null,
          crossesMidnight: false,
          status: onBreak
            ? "ON_BREAK"
            : sess.status === "OPEN"
              ? "WORKING"
              : "DONE",
          statusDetail:
            sess.status === "OPEN" ? "Clocked in" : "Completed today",
          clockInLabel: sess.clockInAt
            ? sess.clockInAt.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : null,
        });
      }

      // Build Decision-Ready Approvals List (leave + attendance reviews)
      const approvals: ApprovalDrawerItem[] = [];
      for (const r of leaveRequests) {
        const sIso = r.startDate.toISOString().slice(0, 10);
        const eIso = r.endDate.toISOString().slice(0, 10);
        const dayShifts = upcomingAssignments.filter(
          (a) =>
            a.kind === "SHIFT" &&
            a.workplaceId === r.workplaceId &&
            a.workDate.toISOString().slice(0, 10) === sIso,
        );
        const scheduledOnDay = new Set(dayShifts.map((d) => d.employeeId));
        const otherScheduledNames = dayShifts
          .filter((d) => d.employeeId !== r.employeeId)
          .map((d) => d.employee.fullName);
        const onLeaveOnDay = approvedLeavesWindow
          .filter(
            (l) =>
              l.workplaceId === r.workplaceId &&
              l.employeeId !== r.employeeId &&
              l.startDate.toISOString().slice(0, 10) <= sIso &&
              l.endDate.toISOString().slice(0, 10) >= sIso,
          )
          .map((l) => l.employee.fullName);
        const totalOnDay = Math.max(scheduledOnDay.size, 1);
        const remainingIfApproved = otherScheduledNames.filter(
          (n) => !onLeaveOnDay.includes(n),
        ).length;
        const required = Math.max(
          ...dayShifts.map((d) => d.shiftTemplate?.minimumHeadcount ?? 0),
          0,
        );
        const shortStaffed = scheduledOnDay.size > 0 && required > 0 && remainingIfApproved < required;
        const sessionText = formatHalfDayLabel(r.halfDaySession).toLowerCase();
        const shortDay = new Date(`${sIso}T00:00:00.000Z`).toLocaleDateString(
          "en-IN",
          { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" },
        );
        const isPending =
          r.status === "PENDING" || r.status === "CANCEL_REQUESTED";

        approvals.push({
          id: `leave-${r.id}`,
          recordId: r.id,
          kind: "leave",
          workplaceId: r.workplaceId,
          workplaceName: r.workplace.name,
          employeeName: r.employee.fullName,
          employeeCode: r.employee.employeeCode,
          status: LEAVE_STATUS_LABELS[r.status] ?? r.status,
          isPending,
          headline: `${r.employee.fullName.split(" ")[0]} requested ${sessionText === "full day" ? `${formatLeaveDays(r.totalHundredths)} off` : `${sessionText} off`}`,
          coverageSummary:
            scheduledOnDay.size > 0
              ? `${remainingIfApproved} of ${totalOnDay} staff available${r.status === "APPROVED" ? "" : " if approved"}`
              : `${formatLeaveDays(r.totalHundredths)} · ${r.leaveType.name}`,
          isShortStaffed: shortStaffed,
          dateLabel: sIso === eIso ? shortDay : `${sIso} → ${eIso}`,
          windowLabel: `${r.leaveType.name} · ${formatLeaveDays(r.totalHundredths)} · ${formatHalfDayLabel(r.halfDaySession)}`,
          reason: r.reason,
          balanceLabel: r.leaveType.isPaid
            ? formatLeaveDays(
                balanceMap.get(`${r.employeeId}::${r.leaveTypeId}`) ?? 0,
              )
            : "Unpaid",
          usesLabel: r.leaveType.isPaid
            ? r.status === "APPROVED"
              ? `Used ${formatLeaveDays(r.totalHundredths)}`
              : `Uses ${formatLeaveDays(r.totalHundredths)} if approved`
            : "Tracked for payroll",
          decisionNote: r.decisionNote,
          reviewedByName: r.reviewedBy?.displayName ?? null,
          coverageDetails: [
            {
              date: sIso,
              workingCount: remainingIfApproved,
              requiredCount: required,
              names: otherScheduledNames.filter((n) => !onLeaveOnDay.includes(n)),
              onLeaveNames: onLeaveOnDay,
              isShortStaffed: shortStaffed,
            },
          ],
        });
      }

      for (const r of attendanceReviews) {
        const wIso = r.workDate.toISOString().slice(0, 10);
        const typeLabel = REVIEW_TYPE_LABELS[r.requestType] ?? "attendance review";
        approvals.push({
          id: `att-${r.id}`,
          recordId: r.id,
          kind: "attendance",
          workplaceId: r.workplaceId,
          workplaceName: r.workplace.name,
          employeeName: r.employee.fullName,
          employeeCode: r.employee.employeeCode,
          status:
            r.status === "APPROVED"
              ? "Approved"
              : r.status === "REJECTED"
                ? "Declined"
                : "Waiting for review",
          isPending: r.status === "PENDING",
          headline: `${r.employee.fullName.split(" ")[0]} · ${typeLabel}`,
          coverageSummary:
            r.requestedMinutes !== null
              ? `Requested ${r.requestedMinutes} min adjustment`
              : "Check punch time & location",
          isShortStaffed: false,
          dateLabel: wIso,
          windowLabel: `${typeLabel.charAt(0).toUpperCase() + typeLabel.slice(1)} · Work date ${wIso}`,
          reason: r.employeeNote,
          decisionNote: r.decisionNote,
          reviewedByName: r.reviewedBy?.displayName ?? null,
          requestedMinutes: r.requestedMinutes,
          punchSummary: r.punchEvent
            ? `${r.punchEvent.direction === "CLOCK_IN" ? "Clock in" : "Clock out"} at ${r.punchEvent.punchedAt.toLocaleString([], {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}${r.punchEvent.distanceMeters !== null ? ` · ${r.punchEvent.distanceMeters} m` : ""}${r.punchEvent.accuracyMeters !== null ? ` (±${Math.round(r.punchEvent.accuracyMeters)} m)` : ""}`
            : null,
        });
      }

      // Sort pending first
      approvals.sort((a, b) => Number(b.isPending) - Number(a.isPending));

      // Branch coverage matrix
      const branches: BranchCoverageRow[] = workplaces.map((wp) => {
        const scheduledSet = new Set(
          todayAssignments
            .filter((a) => a.workplaceId === wp.id && a.kind === "SHIFT")
            .map((a) => a.employeeId),
        );
        const workingCount = openSessionsToday.filter(
          (s) => s.workplaceId === wp.id && s.status === "OPEN",
        ).length;
        const onBreakCount = openSessionsToday.filter(
          (s) => s.workplaceId === wp.id && isSessionOnBreak(s),
        ).length;
        const leaveCount = approvedLeavesWindow.filter(
          (l) =>
            l.workplaceId === wp.id &&
            l.startDate.toISOString().slice(0, 10) <= todayIso &&
            l.endDate.toISOString().slice(0, 10) >= todayIso,
        ).length;
        const waitingCount = approvals.filter(
          (a) => a.workplaceId === wp.id && a.isPending,
        ).length;

        return {
          ...wp,
          scheduled: scheduledSet.size,
          working: workingCount,
          onBreak: onBreakCount,
          onLeave: leaveCount,
          waiting: waitingCount,
        };
      });

      // Upcoming 6 days ledger per workplace
      const upcomingDays: UpcomingDayRow[] = [];
      for (let i = 1; i <= 6; i++) {
        const dIso = addDaysIso(todayIso, i);
        const dObj = new Date(`${dIso}T00:00:00.000Z`);
        const dayShort = dObj.toLocaleDateString("en-IN", {
          weekday: "short",
          timeZone: "UTC",
        });
        const dateNum = dObj.toLocaleDateString("en-IN", {
          day: "numeric",
          timeZone: "UTC",
        });
        for (const wp of workplaces) {
          const dayRows = upcomingAssignments.filter(
            (a) =>
              a.workplaceId === wp.id &&
              a.workDate.toISOString().slice(0, 10) === dIso,
          );
          const hol = upcomingHolidays.find(
            (h) =>
              h.holidayDate.toISOString().slice(0, 10) === dIso &&
              (h.workplaceId === null || h.workplaceId === wp.id),
          );
          const leaveCnt = approvedLeavesWindow.filter(
            (l) =>
              l.workplaceId === wp.id &&
              l.startDate.toISOString().slice(0, 10) <= dIso &&
              l.endDate.toISOString().slice(0, 10) >= dIso,
          ).length;
          upcomingDays.push({
            dateIso: dIso,
            dayShort,
            dateNum,
            workplaceId: wp.id,
            workplaceName: wp.name,
            shiftCount: dayRows.filter((d) => d.kind === "SHIFT").length,
            offCount: dayRows.filter((d) => d.kind === "WEEKLY_OFF").length,
            leaveCount: leaveCnt,
            holidayName: hol?.name ?? null,
            shiftNames: Array.from(
              new Set(
                dayRows
                  .filter((d) => d.kind === "SHIFT" && d.shiftName)
                  .map((d) => d.shiftName!),
              ),
            ),
          });
        }
      }

      const setupChecks = [
        workplaces.length > 0,
        staffCount > 0,
        pendingInvites > 0 || staffCount > 1,
        policyCount > 0,
        publishedRosterCount > 0,
        ...(capMap.kiosk ? [kioskCount > 0] : []),
      ];

      return {
        staffCount,
        branches,
        liveShifts,
        approvals,
        upcomingDays,
        setupDoneCount: setupChecks.filter(Boolean).length,
        setupTotalCount: setupChecks.length,
        openEmployeeSession,
      };
    });

  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  if (isEmployeeOnly) {
    const firstName = ctx.displayName.split(" ")[0] ?? ctx.displayName;
    return (
      <AppShell
        user={{ displayName: ctx.displayName, email: ctx.email }}
        activeMembership={ctx.activeMembership}
        memberships={ctx.memberships}
        enabledCapabilities={enabledCapabilities}
      >
        <WideWorkspace className="max-w-3xl">
          <WorkspaceHeader
            eyebrow={`${workplaceName ?? organizationName} · ${readableDate}`}
            title={`Workday for ${firstName}`}
            subtitle="Clock in, track breaks, check upcoming shifts, or request time off."
            helpHref="/help#employees"
            helpLabel="Guide"
            actions={
              <ActionLink href="/attendance" variant="primary">
                <IconClock size={15} />
                {payload.openEmployeeSession
                  ? "Open shift & clock out"
                  : "Clock in now"}
              </ActionLink>
            }
          />

          <EditorialPanel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface-low)] px-5 py-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                  Current status
                </p>
                <p className="mt-0.5 text-lg font-semibold text-[var(--text-primary)]">
                  {payload.openEmployeeSession
                    ? `Clocked in at ${payload.openEmployeeSession.workplace.name}`
                    : "Not clocked in yet"}
                </p>
              </div>
              <StatusTag tone={payload.openEmployeeSession ? "ok" : "info"} dot>
                {payload.openEmployeeSession ? "On shift" : "Ready"}
              </StatusTag>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {[
                {
                  href: "/attendance",
                  Icon: IconClock,
                  title: "Attendance & breaks",
                  desc: "Clock in, start or end breaks, and review your daily hours.",
                },
                {
                  href: "/schedule",
                  Icon: IconCalendar,
                  title: "My schedule",
                  desc: "Published shifts, weekly days off, branch holidays, and swaps.",
                },
                {
                  href: "/leave#request-leave",
                  Icon: IconSun,
                  title: "Leave & time off",
                  desc: "Check your balance, request full or half days, and track decisions.",
                },
                {
                  href: "/portal",
                  Icon: IconUsers,
                  title: "My portal",
                  desc: "One summary with your week, holidays, balances, and recent history.",
                },
              ].map(({ href, Icon, title, desc }) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-[var(--surface-low)] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--accent)]">
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {title}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)] truncate">
                        {desc}
                      </p>
                    </div>
                  </div>
                  <IconArrowRight size={15} className="shrink-0 text-[var(--text-muted)]" />
                </Link>
              ))}
            </div>
          </EditorialPanel>
        </WideWorkspace>
      </AppShell>
    );
  }

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <OwnerDashboardClient
        organizationName={organizationName}
        workplaceScopedName={workplaceName}
        isManager={isManager}
        readableDate={readableDate}
        todayIso={todayIso}
        branches={payload.branches}
        liveShifts={payload.liveShifts}
        approvals={payload.approvals}
        upcomingDays={payload.upcomingDays}
        staffCount={payload.staffCount}
        setupDoneCount={payload.setupDoneCount}
        setupTotalCount={payload.setupTotalCount}
      />
    </AppShell>
  );
}
