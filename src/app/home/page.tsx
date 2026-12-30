import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  ActionLink,
  EditorialPanel,
  PanelHeader,
  StatusTag,
} from "@/components/editorial-ui";
import {
  IconArrowRight,
  IconCalendar,
  IconCheck,
  IconClock,
  IconMapPin,
  IconSliders,
  IconSun,
  IconTablet,
  IconUsers,
} from "@/components/icons";
import { WideWorkspace, WorkspaceHeader } from "@/components/workspace-layout";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { withTenantContext } from "@/server/tenant";

export const dynamic = "force-dynamic";

const REVIEW_TYPE_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSED_CLOCK_OUT: "Missed clock-out",
  LOCATION_REVIEW: "Location check",
  UNSCHEDULED_PUNCH: "Unscheduled punch",
  BREAK_CORRECTION: "Break fix",
  OVERTIME_APPROVAL: "Overtime approval",
};

interface DecisionItem {
  id: string;
  kind: "attendance" | "leave";
  title: string;
  meta: string;
  detail: string;
  href: string;
  cta: string;
  urgent: boolean;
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
  const readableDate = new Date(`${todayIso}T00:00:00.000Z`).toLocaleDateString(
    "en-IN",
    {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    },
  );

  const [capMap, data] = await Promise.all([
    getCapabilityMap(prisma, organizationId),
    withTenantContext(prisma, organizationId, async (tx) => {
      const wpFilter = isManager && workplaceId ? { workplaceId } : {};
      const empWpFilter =
        isManager && workplaceId ? { primaryWorkplaceId: workplaceId } : {};

      const [
        workplaces,
        staffCount,
        openSessionsToday,
        scheduledToday,
        approvedLeaveToday,
        pendingAttendance,
        pendingLeaves,
        pendingInvites,
        publishedRosterCount,
        policyCount,
        kioskCount,
        openEmployeeSession,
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
            status: "OPEN",
            workDate: todayDate,
            ...wpFilter,
          },
          select: { workplaceId: true },
        }),
        tx.shiftAssignment.findMany({
          where: {
            organizationId,
            workDate: todayDate,
            kind: "SHIFT",
            roster: { status: "PUBLISHED" },
            ...wpFilter,
          },
          select: {
            employeeId: true,
            workplaceId: true,
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            organizationId,
            status: "APPROVED",
            startDate: { lte: todayDate },
            endDate: { gte: todayDate },
            ...wpFilter,
          },
          select: { workplaceId: true, employeeId: true },
        }),
        tx.attendanceReviewRequest.findMany({
          where: { organizationId, status: "PENDING", ...wpFilter },
          orderBy: { createdAt: "asc" },
          take: 6,
          select: {
            id: true,
            requestType: true,
            workDate: true,
            workplaceId: true,
            employeeNote: true,
            employee: { select: { fullName: true } },
            workplace: { select: { name: true } },
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            organizationId,
            status: { in: ["PENDING", "CANCEL_REQUESTED"] },
            ...wpFilter,
          },
          orderBy: { createdAt: "asc" },
          take: 6,
          select: {
            id: true,
            status: true,
            startDate: true,
            endDate: true,
            workplaceId: true,
            reason: true,
            employee: { select: { fullName: true } },
            workplace: { select: { name: true } },
            leaveType: { select: { name: true } },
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
      ]);

      // Build per-branch live summary rows
      const branchRows = workplaces.map((wp) => {
        const scheduledSet = new Set(
          scheduledToday
            .filter((a) => a.workplaceId === wp.id)
            .map((a) => a.employeeId),
        );
        const workingCount = openSessionsToday.filter(
          (s) => s.workplaceId === wp.id,
        ).length;
        const leaveSet = new Set(
          approvedLeaveToday
            .filter((l) => l.workplaceId === wp.id)
            .map((l) => l.employeeId),
        );
        const attWait = pendingAttendance.filter(
          (r) => r.workplaceId === wp.id,
        ).length;
        const leaveWait = pendingLeaves.filter(
          (l) => l.workplaceId === wp.id,
        ).length;

        return {
          ...wp,
          scheduled: scheduledSet.size,
          working: workingCount,
          onLeave: leaveSet.size,
          exceptions: attWait + leaveWait,
          attWait,
          leaveWait,
        };
      });

      const decisions: DecisionItem[] = [
        ...pendingAttendance.map((r) => ({
          id: `att-${r.id}`,
          kind: "attendance" as const,
          title: `${r.employee.fullName} · ${REVIEW_TYPE_LABELS[r.requestType] ?? "Attendance review"}`,
          meta: `${r.workplace.name} · ${r.workDate.toISOString().slice(0, 10)}`,
          detail: r.employeeNote,
          href: "/attendance/review",
          cta: "Review",
          urgent: true,
        })),
        ...pendingLeaves.map((l) => {
          const s = l.startDate.toISOString().slice(0, 10);
          const e = l.endDate.toISOString().slice(0, 10);
          return {
            id: `leave-${l.id}`,
            kind: "leave" as const,
            title: `${l.employee.fullName} · ${l.status === "CANCEL_REQUESTED" ? "Cancel leave" : l.leaveType.name}`,
            meta: `${l.workplace.name} · ${s === e ? s : `${s} – ${e}`}`,
            detail: l.reason,
            href: "/leave",
            cta: "Decide",
            urgent: l.status === "CANCEL_REQUESTED",
          };
        }),
      ];

      return {
        branchRows,
        decisions,
        staffCount,
        totalWorking: openSessionsToday.length,
        totalScheduled: new Set(scheduledToday.map((s) => s.employeeId)).size,
        totalOnLeave: new Set(approvedLeaveToday.map((l) => l.employeeId)).size,
        pendingAttCount: pendingAttendance.length,
        pendingLeaveCount: pendingLeaves.length,
        pendingInvites,
        publishedRosterCount,
        policyCount,
        kioskCount,
        openEmployeeSession,
      };
    }),
  ]);

  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  const firstName = ctx.displayName.split(" ")[0] ?? ctx.displayName;
  const totalWaiting = data.pendingAttCount + data.pendingLeaveCount;

  // Employee-focused warm editorial workspace
  if (isEmployeeOnly) {
    return (
      <AppShell
        user={{ displayName: ctx.displayName, email: ctx.email }}
        activeMembership={ctx.activeMembership}
        memberships={ctx.memberships}
        enabledCapabilities={enabledCapabilities}
      >
        <WideWorkspace className="max-w-4xl">
          <WorkspaceHeader
            eyebrow={`${workplaceName ?? organizationName} · ${readableDate}`}
            title={`Workday for ${firstName}`}
            subtitle="Clock in or out, check upcoming shifts, or request time off."
            helpHref="/help#employees"
            helpLabel="Guide"
            actions={
              <ActionLink href="/attendance" variant="primary">
                <IconClock size={15} />
                {data.openEmployeeSession
                  ? "Open shift & clock out"
                  : "Clock in now"}
              </ActionLink>
            }
          />

          <EditorialPanel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--surface-low)] px-5 py-4 border-b border-[var(--border)]">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                  Current status
                </p>
                <p className="mt-0.5 text-lg font-semibold text-[var(--text-primary)]">
                  {data.openEmployeeSession
                    ? `Clocked in at ${data.openEmployeeSession.workplace.name}`
                    : "Not clocked in yet"}
                </p>
              </div>
              <StatusTag tone={data.openEmployeeSession ? "ok" : "info"} dot>
                {data.openEmployeeSession ? "On shift" : "Ready"}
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

  const setupChecklist = [
    {
      label: "Branches & locations",
      done: data.branchRows.length > 0,
      href: "/workplaces",
    },
    {
      label: "Staff profiles",
      done: data.staffCount > 0,
      href: "/employees",
    },
    {
      label: "Team invitations",
      done: data.pendingInvites > 0 || data.staffCount > 1,
      href: "/invites",
    },
    {
      label: "Attendance rules",
      done: data.policyCount > 0,
      href: "/policies",
    },
    {
      label: "Weekly roster published",
      done: data.publishedRosterCount > 0,
      href: "/rosters",
    },
    ...(capMap.kiosk
      ? [
          {
            label: "Branch kiosk paired",
            done: data.kioskCount > 0,
            href: "/kiosk/admin",
          },
        ]
      : []),
  ];
  const setupDoneCount = setupChecklist.filter((s) => s.done).length;
  const allSetupDone = setupDoneCount === setupChecklist.length;

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <WideWorkspace>
        {/* Editorial Header with integrated context eyebrow & inline live readout */}
        <WorkspaceHeader
          eyebrow={
            isManager
              ? `${organizationName} · ${workplaceName ?? "Assigned branch"} · ${readableDate}`
              : `${organizationName} · All branches (${data.branchRows.length}) · ${readableDate}`
          }
          title={
            isManager
              ? `${workplaceName ?? "Branch"} operations`
              : "Today’s operations"
          }
          subtitle={
            isManager
              ? "Live team presence, branch coverage, and items waiting for your decision."
              : "Branch-by-branch coverage and decisions waiting across your business."
          }
          helpHref={isManager ? "/help#managers" : "/help#getting-started"}
          helpLabel="How to use"
          actions={
            <>
              <ActionLink href="/rosters" variant="secondary">
                <IconCalendar size={14} />
                Open roster
              </ActionLink>
              {!isManager && (
                <ActionLink href="/employees" variant="primary">
                  <IconUsers size={14} />
                  Add staff
                </ActionLink>
              )}
            </>
          }
        />

        {/* Quiet inline operational ledger strip (NOT interchangeable KPI cards!) */}
        <section
          aria-label="Live headcount summary"
          className="flex flex-wrap items-baseline gap-x-8 gap-y-3 border-b border-[var(--border)] pb-5"
        >
          <div className="flex items-baseline gap-2">
            <span className="text-[28px] font-semibold tracking-[-0.03em] text-[var(--text-primary)] tnum">
              {data.totalWorking}
            </span>
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              working now of{" "}
              <span className="font-semibold text-[var(--text-primary)] tnum">
                {data.totalScheduled}
              </span>{" "}
              scheduled
            </span>
          </div>

          <span className="hidden h-5 w-px bg-[var(--border)] sm:inline-block" aria-hidden="true" />

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-[var(--text-secondary)]">
            <span>
              <strong className="font-semibold text-[var(--text-primary)] tnum">
                {data.staffCount}
              </strong>{" "}
              active staff
            </span>
            <span>
              <strong className="font-semibold text-[var(--text-primary)] tnum">
                {data.totalOnLeave}
              </strong>{" "}
              on leave today
            </span>
            <span className={totalWaiting > 0 ? "text-[var(--warn-text)]" : ""}>
              <strong className="font-semibold tnum">{totalWaiting}</strong>{" "}
              waiting for decision
            </span>
          </div>
        </section>

        {/* Primary asymmetric operations split: Branch Coverage Ledger (7) | Decision Queue (5) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* LEFT: Branch Coverage Ledger — clean white hairline table/rows */}
          <EditorialPanel className="lg:col-span-7 overflow-hidden">
            <PanelHeader
              eyebrow="Live presence"
              title="Branch coverage"
              subtitle={`Today’s staffing across ${data.branchRows.length} active location${data.branchRows.length === 1 ? "" : "s"}.`}
              action={
                <Link
                  href="/workplaces"
                  className="text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  Manage locations →
                </Link>
              }
            />

            {data.branchRows.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  No branches added yet
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Add your first office, store, or branch to start scheduling staff.
                </p>
                <div className="mt-3">
                  <ActionLink href="/workplaces" variant="primary">
                    Add first branch
                  </ActionLink>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-[var(--border)] text-[13px]">
                  <thead className="bg-[var(--surface-low)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    <tr>
                      <th className="px-5 py-2.5 text-left whitespace-nowrap">Branch</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Scheduled</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Working</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">On leave</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Waiting</th>
                      <th className="px-5 py-2.5 text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {data.branchRows.map((b) => (
                      <tr
                        key={b.id}
                        className="hover:bg-[var(--surface-low)] transition-colors"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
                              <IconMapPin size={14} />
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold text-[var(--text-primary)] truncate">
                                {b.name}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] tnum">
                                <span className="font-mono">{b.code}</span> ·{" "}
                                {b.timezone} · {b.geofenceRadiusMeters} m area
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5 text-right font-medium text-[var(--text-secondary)] tnum">
                          {b.scheduled}
                        </td>
                        <td className="px-3 py-3.5 text-right tnum">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                b.working > 0
                                  ? "bg-[var(--color-ok-dot)]"
                                  : "bg-[var(--border-strong)]"
                              }`}
                            />
                            {b.working}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-right font-medium text-[var(--text-secondary)] tnum">
                          {b.onLeave}
                        </td>
                        <td className="px-3 py-3.5 text-right tnum">
                          {b.exceptions > 0 ? (
                            <StatusTag tone="warn" dot>
                              {b.exceptions}
                            </StatusTag>
                          ) : (
                            <span className="text-[var(--text-muted)]">0</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Link
                            href="/rosters"
                            className="text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                          >
                            Roster →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Quick inline operations index below branch rows */}
            <div className="grid grid-cols-2 divide-y sm:grid-cols-4 sm:divide-y-0 sm:divide-x divide-[var(--border)] border-t border-[var(--border)] bg-[var(--surface-low)]">
              {[
                { label: "Weekly roster", href: "/rosters", Icon: IconCalendar },
                { label: "Staff directory", href: "/employees", Icon: IconUsers },
                { label: "Attendance rules", href: "/policies", Icon: IconSliders },
                { label: "Kiosk & POS", href: "/kiosk/admin", Icon: IconTablet },
              ].map(({ label, href, Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center gap-2 px-4 py-3 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--color-teal-ink)] transition-colors"
                >
                  <Icon size={14} className="text-[var(--text-muted)] shrink-0" />
                  <span className="truncate">{label}</span>
                </Link>
              ))}
            </div>
          </EditorialPanel>

          {/* RIGHT: Decision Queue — distinct warm-cream editorial surface */}
          <aside
            aria-label="Decision queue"
            className={`lg:col-span-5 rounded-[var(--radius-panel)] border overflow-hidden ${
              totalWaiting > 0
                ? "border-[var(--color-warn-border)] bg-[var(--surface-low)]"
                : "border-[var(--border)] bg-[var(--surface-low)]"
            }`}
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Action queue
                </p>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Waiting for your decision
                </h2>
              </div>
              <StatusTag tone={totalWaiting > 0 ? "warn" : "ok"} dot>
                {totalWaiting > 0 ? `${totalWaiting} pending` : "All clear"}
              </StatusTag>
            </div>

            {data.decisions.length === 0 ? (
              <div className="px-5 py-8 text-sm text-[var(--text-secondary)] space-y-3">
                <p>
                  No attendance exceptions or leave requests are waiting right now.
                  Check the upcoming week or review branch settings anytime.
                </p>
                <div className="flex flex-wrap gap-2">
                  <ActionLink href="/attendance/review" variant="secondary">
                    Attendance reviews
                  </ActionLink>
                  <ActionLink href="/leave" variant="secondary">
                    Leave inbox
                  </ActionLink>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.decisions.map((item) => (
                  <li
                    key={item.id}
                    className={`relative px-5 py-3.5 flex items-start justify-between gap-3 ${
                      item.urgent ? "border-l-2 border-l-[var(--color-warn-dot)]" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium text-[var(--text-muted)] tnum">
                        {item.meta}
                      </p>
                      {item.detail && (
                        <p className="mt-1 text-xs text-[var(--text-secondary)] line-clamp-2">
                          {item.detail}
                        </p>
                      )}
                    </div>
                    <Link
                      href={item.href}
                      className="shrink-0 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-teal-ink)] hover:bg-[var(--accent-soft)] transition-colors"
                    >
                      {item.cta} →
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-2.5 text-xs">
              <Link
                href="/attendance/review"
                className="font-semibold text-[var(--text-secondary)] hover:text-[var(--accent)] tnum"
              >
                Attendance reviews ({data.pendingAttCount})
              </Link>
              <Link
                href="/leave"
                className="font-semibold text-[var(--text-secondary)] hover:text-[var(--accent)] tnum"
              >
                Leave approvals ({data.pendingLeaveCount})
              </Link>
            </div>
          </aside>
        </div>

        {/* Quiet setup checklist horizontal strip for Owner/Admin */}
        {!isManager && (
          <section className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Setup
                </span>
                <span className="text-[13px] font-semibold text-[var(--text-primary)] tnum">
                  {setupDoneCount} of {setupChecklist.length} complete
                </span>
                {allSetupDone && (
                  <StatusTag tone="ok" dot>
                    Ready
                  </StatusTag>
                )}
              </div>
              <div className="h-1.5 w-36 overflow-hidden rounded-full bg-[var(--surface-inset)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all"
                  style={{
                    width: `${Math.round((setupDoneCount / setupChecklist.length) * 100)}%`,
                  }}
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {setupChecklist.map((step) => (
                <Link
                  key={step.label}
                  href={step.href}
                  className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs font-medium transition-colors ${
                    step.done
                      ? "border-[var(--border)] bg-[var(--surface-low)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
                      : "border-[var(--color-teal-border)] bg-[var(--accent-soft)] text-[var(--color-teal-ink)] font-semibold hover:opacity-90"
                  }`}
                >
                  {step.done ? (
                    <IconCheck size={12} className="text-[var(--color-ok-dot)]" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                  )}
                  {step.label}
                </Link>
              ))}
            </div>
          </section>
        )}
      </WideWorkspace>
    </AppShell>
  );
}
