import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { StatusTag } from "@/components/editorial-ui";
import { formatDurationMinutes } from "@/modules/attendance/calculator";
import { formatHalfDayLabel, formatLeaveDays } from "@/modules/leave/calculator";
import { getPortalSummaryForActor } from "@/modules/leave/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

const REQUEST_STATUS_MAP: Record<
  string,
  { label: string; tone: "ok" | "warn" | "err" | "neutral" }
> = {
  PENDING: { label: "Awaiting approval", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Declined", tone: "err" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
  CANCEL_REQUESTED: { label: "Cancellation pending", tone: "warn" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export default async function PortalPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/portal");
  if (!ctx.activeMembership) redirect("/onboarding");

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const prisma = getPrisma();
  const [summary, capMap] = await Promise.all([
    getPortalSummaryForActor(prisma, actor),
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
      <div className="w-full space-y-5">
        <header className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
              {summary.linked && summary.employee
                ? `Hi, ${summary.employee.fullName.split(" ")[0]}`
                : "My Portal"}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {summary.linked && summary.employee
                ? `${summary.employee.workplaceName} · ${summary.employee.jobTitle ?? summary.employee.employeeCode}`
                : "Your schedule, attendance, leave balance, and upcoming holidays."}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/payroll?tab=statements"
              className="inline-flex h-[38px] items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              My statements
            </Link>
            <Link
              href="/attendance"
              className="inline-flex h-[38px] items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Clock in / out
            </Link>
            <Link
              href="/leave#request-leave"
              className="inline-flex h-[38px] items-center justify-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_2px_8px_rgba(79,70,229,0.25)]"
            >
              Request leave
            </Link>
          </div>
        </header>

        {!summary.linked ? (
          <div className="keka-card p-6 text-sm text-[var(--text-secondary)]">
            This account isn&apos;t linked to an active staff profile yet. You
            can manage staff schedules, leave approvals, and settings from the
            navigation menu.
          </div>
        ) : (
          <>
            {/* Unified Top Strip: Today's Status + Leave Balances */}
            <section className="keka-card grid grid-cols-1 divide-y divide-[var(--border)] lg:grid-cols-12 lg:divide-y-0 lg:divide-x overflow-hidden">
              <div className="lg:col-span-4 flex items-center justify-between gap-3 p-5 bg-[#FAFBFF]">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                    Today&apos;s status
                  </p>
                  <p className="mt-1 text-[18px] font-bold text-[var(--text-primary)]">
                    {summary.openSession
                      ? summary.openSession.hasUnclosedBreak
                        ? "On break"
                        : "Clocked in"
                      : "Not clocked in yet"}
                  </p>
                </div>
                <Link
                  href="/attendance"
                  className="shrink-0 rounded-[8px] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[#E0E7FF]"
                >
                  Open →
                </Link>
              </div>

              <div className="lg:col-span-8 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Leave balances
                  </h2>
                  <Link
                    href="/leave"
                    className="text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    View history →
                  </Link>
                </div>
                {summary.leaveBalances.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No leave types configured yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {summary.leaveBalances.map((lb) => (
                      <div
                        key={lb.leaveTypeId}
                        className="rounded-[9px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3"
                      >
                        <p className="text-[11.5px] font-medium text-[var(--text-secondary)] truncate">
                          {lb.name}
                        </p>
                        <p className="mt-1 text-[20px] font-bold text-[var(--text-primary)] tnum">
                          {lb.isPaid
                            ? formatLeaveDays(lb.availableHundredths)
                            : "Unpaid"}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tnum">
                          Pending: {formatLeaveDays(lb.pendingHundredths)} · Used:{" "}
                          {formatLeaveDays(lb.usedHundredths)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Balanced 2-Column Workspace */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
              {/* Left (7 cols): Next 7 Days + Recent Attendance */}
              <div className="lg:col-span-7 space-y-5 min-w-0">
                <section className="keka-card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
                    <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                      Next 7 days
                    </h2>
                    <Link
                      href="/schedule"
                      className="text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      Full schedule →
                    </Link>
                  </div>
                  <div className="divide-y divide-[var(--border)]">
                    {summary.upcomingSchedule.map((day) => (
                      <div
                        key={day.date}
                        className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-[var(--surface-subtle)]"
                      >
                        <div>
                          <p className="font-semibold text-[var(--text-primary)] tnum">
                            {day.date}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)]">
                            {day.kind === "HOLIDAY"
                              ? `Holiday: ${day.holidayName ?? "Closed"}`
                              : day.kind === "WEEKLY_OFF"
                                ? "Weekly day off"
                                : day.kind === "SHIFT"
                                  ? `${day.shiftName ?? "Shift"} · ${day.startTimeLocal ?? ""}–${day.endTimeLocal ?? ""}${day.crossesMidnight ? " (overnight)" : ""}`
                                  : "No published shift"}
                          </p>
                        </div>
                        {day.approvedLeave && (
                          <StatusTag
                            tone={day.approvedLeave.isPaid ? "teal" : "neutral"}
                          >
                            {formatHalfDayLabel(day.approvedLeave.halfDaySession)} ·{" "}
                            {day.approvedLeave.leaveTypeName}
                          </StatusTag>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                <section className="keka-card overflow-hidden">
                  <div className="border-b border-[var(--border)] px-5 py-3.5">
                    <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                      Recent attendance
                    </h2>
                  </div>
                  {summary.recentDailyRecords.length === 0 ? (
                    <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                      No attendance records yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {summary.recentDailyRecords.map((rec) => (
                        <div key={rec.id} className="px-5 py-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)] tnum">
                              {rec.workDate}
                            </span>
                            <span className="font-semibold text-[var(--accent)] tnum">
                              {formatDurationMinutes(rec.netWorkingMinutes)} worked
                            </span>
                          </div>
                          <p className="mt-0.5 text-[var(--text-secondary)]">
                            {rec.employeeStatusMessage}
                          </p>
                          {rec.approvedLeave && (
                            <p className="mt-1.5 inline-block rounded-[6px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                              {rec.approvedLeave.workedPortionLabel
                                ? `${rec.approvedLeave.workedPortionLabel} + ${rec.approvedLeave.leavePortionLabel}`
                                : rec.approvedLeave.leavePortionLabel}{" "}
                              · {rec.approvedLeave.leaveTypeName} (
                              {rec.approvedLeave.isPaid ? "Paid" : "Unpaid"})
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Right (5 cols): My Leave Requests + Upcoming Holidays */}
              <div className="lg:col-span-5 space-y-5 min-w-0">
                <section className="keka-card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
                    <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                      My leave requests
                    </h2>
                    <Link
                      href="/leave#request-leave"
                      className="text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      New →
                    </Link>
                  </div>
                  {summary.recentRequests.length === 0 ? (
                    <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                      You haven&apos;t submitted any leave requests yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {summary.recentRequests.map((req) => {
                        const st = REQUEST_STATUS_MAP[req.status] ?? {
                          label: req.status,
                          tone: "neutral" as const,
                        };
                        return (
                          <div
                            key={req.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                          >
                            <div>
                              <p className="font-semibold text-[var(--text-primary)]">
                                {req.leaveTypeName} ·{" "}
                                {formatLeaveDays(req.totalHundredths)}
                              </p>
                              <p className="text-[var(--text-muted)] tnum">
                                {req.startDate === req.endDate
                                  ? req.startDate
                                  : `${req.startDate}–${req.endDate}`}{" "}
                                · {formatHalfDayLabel(req.halfDaySession)}
                              </p>
                            </div>
                            <StatusTag tone={st.tone} dot>
                              {st.label}
                            </StatusTag>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="keka-card overflow-hidden">
                  <div className="border-b border-[var(--border)] px-5 py-3.5">
                    <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                      Upcoming holidays
                    </h2>
                  </div>
                  {summary.upcomingHolidays.length === 0 ? (
                    <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                      No holidays scheduled in the next 60 days.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {summary.upcomingHolidays.map((h) => (
                        <div
                          key={h.id}
                          className="flex items-center justify-between gap-2 px-5 py-3 text-xs"
                        >
                          <span className="font-semibold text-[var(--text-primary)]">
                            {h.name}
                          </span>
                          <span className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-0.5 font-medium text-[var(--warn-text)] tnum">
                            {h.date}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
