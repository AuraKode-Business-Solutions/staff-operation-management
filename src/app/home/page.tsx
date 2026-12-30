import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { WideWorkspace, WorkspaceHeader } from "@/components/workspace-layout";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { withTenantContext } from "@/server/tenant";

export const dynamic = "force-dynamic";

export default async function RoleHomePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/home");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { organizationId, role, workplaceId, organizationName, workplaceName } =
    ctx.activeMembership;
  const prisma = getPrisma();
  const isManager = role === "MANAGER";
  const isEmployeeOnly = role === "EMPLOYEE" || role === "FIELD_REP";

  const [capMap, stats] = await Promise.all([
    getCapabilityMap(prisma, organizationId),
    withTenantContext(prisma, organizationId, async (tx) => {
      const wpFilter = isManager && workplaceId ? { workplaceId } : {};
      const empWpFilter =
        isManager && workplaceId ? { primaryWorkplaceId: workplaceId } : {};
      const todayIso = new Date().toISOString().slice(0, 10);
      const todayDate = new Date(`${todayIso}T00:00:00.000Z`);

      const [
        branchCount,
        staffCount,
        workingNowCount,
        pendingAttendanceReviews,
        pendingLeaveReviews,
        pendingInvites,
        publishedRosterCount,
        policyCount,
        kioskCount,
        openEmployeeSession,
        employeeRecord,
      ] = await Promise.all([
        tx.workplace.count({
          where: {
            organizationId,
            isActive: true,
            ...(isManager && workplaceId ? { id: workplaceId } : {}),
          },
        }),
        tx.employee.count({
          where: { organizationId, status: "ACTIVE", ...empWpFilter },
        }),
        tx.attendanceSession.count({
          where: {
            organizationId,
            status: "OPEN",
            workDate: todayDate,
            ...wpFilter,
          },
        }),
        tx.attendanceReviewRequest.count({
          where: { organizationId, status: "PENDING", ...wpFilter },
        }),
        tx.leaveRequest.count({
          where: {
            organizationId,
            status: { in: ["PENDING", "CANCEL_REQUESTED"] },
            ...wpFilter,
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
          select: { id: true, workDate: true },
        }),
        tx.employee.findFirst({
          where: { organizationId, userId: ctx.userId, status: "ACTIVE" },
          select: { id: true, fullName: true },
        }),
      ]);

      return {
        branchCount,
        staffCount,
        workingNowCount,
        pendingAttendanceReviews,
        pendingLeaveReviews,
        pendingInvites,
        publishedRosterCount,
        policyCount,
        kioskCount,
        openEmployeeSession,
        employeeRecord,
      };
    }),
  ]);

  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  const firstName = ctx.displayName.split(" ")[0] ?? ctx.displayName;
  const totalWaiting = stats.pendingAttendanceReviews + stats.pendingLeaveReviews;

  if (isEmployeeOnly) {
    return (
      <AppShell
        user={{ displayName: ctx.displayName, email: ctx.email }}
        activeMembership={ctx.activeMembership}
        memberships={ctx.memberships}
        enabledCapabilities={enabledCapabilities}
      >
        <WideWorkspace>
          <WorkspaceHeader
            title={`Hi, ${firstName}`}
            subtitle={`Your workspace at ${workplaceName ?? organizationName}. Pick what you'd like to do today.`}
            helpHref="/help#employees"
            helpLabel="How to use"
            actions={
              <Link
                href="/attendance"
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95"
              >
                {stats.openEmployeeSession ? "Open shift & clock out" : "Clock in now"}
              </Link>
            }
          />

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Link
              href="/attendance"
              className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm hover:border-teal-accent transition-colors"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Today
              </p>
              <p className="mt-2 text-xl font-bold text-slate-900">
                {stats.openEmployeeSession ? "Clocked in" : "Not clocked in"}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Tap to clock in, take a break, or check hours worked after breaks.
              </p>
            </Link>

            <Link
              href="/schedule"
              className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm hover:border-teal-accent transition-colors"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                My schedule
              </p>
              <p className="mt-2 text-xl font-bold text-slate-900">
                Next shifts
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Check your published shifts, days off, holidays, and swap requests.
              </p>
            </Link>

            <Link
              href="/leave#request-leave"
              className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm hover:border-teal-accent transition-colors"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Leave & time off
              </p>
              <p className="mt-2 text-xl font-bold text-slate-900">
                Request time off
              </p>
              <p className="mt-1 text-xs text-slate-600">
                View your balance, request a full or half day, and track approvals.
              </p>
            </Link>

            <Link
              href="/portal"
              className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm hover:border-teal-accent transition-colors"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                My portal
              </p>
              <p className="mt-2 text-xl font-bold text-slate-900">
                All in one view
              </p>
              <p className="mt-1 text-xs text-slate-600">
                See today, upcoming shifts, holidays, balances, and recent history together.
              </p>
            </Link>
          </div>
        </WideWorkspace>
      </AppShell>
    );
  }

  const setupChecklist = [
    {
      label: "Add your first branch or work location",
      done: stats.branchCount > 0,
      href: "/workplaces",
      cta: "Branches & locations",
    },
    {
      label: "Add team members to the staff list",
      done: stats.staffCount > 0,
      href: "/employees",
      cta: "Staff directory",
    },
    {
      label: "Invite a branch manager or team member to sign in",
      done: stats.pendingInvites > 0 || stats.staffCount > 1,
      href: "/invites",
      cta: "Invitations",
    },
    {
      label: "Set and publish attendance rules",
      done: stats.policyCount > 0,
      href: "/policies",
      cta: "Attendance rules",
    },
    {
      label: "Publish your weekly schedule",
      done: stats.publishedRosterCount > 0,
      href: "/rosters",
      cta: "Weekly roster",
    },
    ...(capMap.kiosk
      ? [
          {
            label: "Pair a shared branch kiosk (optional)",
            done: stats.kioskCount > 0,
            href: "/kiosk/admin",
            cta: "Shared kiosk",
          },
        ]
      : []),
  ];

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <WideWorkspace>
        <WorkspaceHeader
          title={
            isManager
              ? `${workplaceName ?? "Branch"} today`
              : `${organizationName} today`
          }
          subtitle={
            isManager
              ? `Your team, schedules, and approvals for ${workplaceName ?? "your branch"} only.`
              : "See who is working, what needs your decision, and jump straight to everyday tasks."
          }
          helpHref={isManager ? "/help#managers" : "/help#getting-started"}
          helpLabel="How to use"
          actions={
            <div className="flex flex-wrap gap-2">
              <Link
                href="/rosters"
                className="inline-flex min-h-[42px] items-center rounded-lg border border-outline-soft bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-surface-container"
              >
                Publish schedule
              </Link>
              {!isManager && (
                <Link
                  href="/employees"
                  className="inline-flex min-h-[42px] items-center rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-95"
                >
                  Add staff
                </Link>
              )}
            </div>
          }
        />

        {/* Scope hint for branch manager */}
        {isManager && (
          <div className="rounded-xl border border-info-dot/25 bg-info-bg px-4 py-3 text-xs text-info-text">
            Showing <strong>{workplaceName ?? "your assigned branch"}</strong> only. Other branches and business-wide settings are hidden for your role.
          </div>
        )}

        {/* 4-column responsive KPI row */}
        <section className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">Active staff</p>
            <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
              {stats.staffCount}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Across {stats.branchCount} branch{stats.branchCount === 1 ? "" : "es"}
            </p>
          </div>
          <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">Clocked in now</p>
            <p className="mt-2 text-3xl font-bold text-brand-primary tabular-nums">
              {stats.workingNowCount}
            </p>
            <p className="mt-1 text-xs text-slate-500">Live today</p>
          </div>
          <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              Attendance waiting review
            </p>
            <p className="mt-2 text-3xl font-bold text-warn-dot tabular-nums">
              {stats.pendingAttendanceReviews}
            </p>
            <Link
              href="/attendance/review"
              className="mt-1 inline-block text-xs font-semibold text-brand-primary hover:underline"
            >
              Open attendance reviews →
            </Link>
          </div>
          <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              Leave awaiting approval
            </p>
            <p className="mt-2 text-3xl font-bold text-info-dot tabular-nums">
              {stats.pendingLeaveReviews}
            </p>
            <Link
              href="/leave"
              className="mt-1 inline-block text-xs font-semibold text-brand-primary hover:underline"
            >
              Open leave approvals →
            </Link>
          </div>
        </section>

        {/* Main 2-column desktop workspace split */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left: Decisions & everyday tasks (7 cols) */}
          <section className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  Needs your attention
                </h2>
                <span className="rounded-full bg-surface-container px-2.5 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                  {totalWaiting} waiting
                </span>
              </div>

              {totalWaiting === 0 ? (
                <p className="mt-3 text-sm text-slate-600">
                  You&apos;re all caught up — no attendance exceptions or leave requests are waiting right now.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {stats.pendingAttendanceReviews > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {stats.pendingAttendanceReviews} attendance review
                          {stats.pendingAttendanceReviews === 1 ? "" : "s"}
                        </p>
                        <p className="text-xs text-slate-600">
                          Missed punches, location checks, break fixes, or overtime waiting for a decision.
                        </p>
                      </div>
                      <Link
                        href="/attendance/review"
                        className="rounded-lg bg-brand-primary px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        Review attendance
                      </Link>
                    </div>
                  )}
                  {stats.pendingLeaveReviews > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {stats.pendingLeaveReviews} leave request
                          {stats.pendingLeaveReviews === 1 ? "" : "s"}
                        </p>
                        <p className="text-xs text-slate-600">
                          Check remaining balances and branch coverage before approving.
                        </p>
                      </div>
                      <Link
                        href="/leave"
                        className="rounded-lg bg-brand-primary px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        Review leave
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Everyday task shortcuts */}
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  title: "Weekly schedule",
                  desc: "Assign shifts, spot overlaps, and publish to your team.",
                  href: "/rosters",
                },
                {
                  title: "Staff directory",
                  desc: "View profiles, add new staff, or import from CSV.",
                  href: "/employees",
                },
                {
                  title: "Attendance rules",
                  desc: "Set late allowance, break rules, and check future changes.",
                  href: "/policies",
                },
                {
                  title: "Shared kiosk & POS",
                  desc: "Pair a branch tablet, set staff PINs, or test POS sync.",
                  href: "/kiosk/admin",
                },
              ].map((card) => (
                <Link
                  key={card.href}
                  href={card.href}
                  className="rounded-xl border border-outline-soft bg-white p-4 shadow-sm hover:border-teal-accent transition-colors"
                >
                  <p className="text-sm font-semibold text-slate-900">{card.title}</p>
                  <p className="mt-1 text-xs text-slate-600">{card.desc}</p>
                </Link>
              ))}
            </div>
          </section>

          {/* Right: Getting started checklist (5 cols) */}
          {!isManager && (
            <section className="lg:col-span-5 rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                Setup checklist
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Everything needed to run attendance and scheduling smoothly.
              </p>
              <ul className="mt-4 space-y-2.5">
                {setupChecklist.map((step) => (
                  <li
                    key={step.label}
                    className="flex items-center justify-between gap-3 rounded-lg border border-outline-soft bg-surface-low px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                          step.done
                            ? "bg-ok-bg text-ok-text"
                            : "bg-surface-container text-slate-500"
                        }`}
                      >
                        {step.done ? "✓" : "·"}
                      </span>
                      <span
                        className={
                          step.done
                            ? "text-slate-600 line-through"
                            : "font-medium text-slate-900"
                        }
                      >
                        {step.label}
                      </span>
                    </div>
                    <Link
                      href={step.href}
                      className="shrink-0 font-semibold text-brand-primary hover:underline"
                    >
                      {step.cta}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </WideWorkspace>
    </AppShell>
  );
}
