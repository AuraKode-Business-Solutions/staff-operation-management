import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { formatDurationMinutes } from "@/modules/attendance/calculator";
import { formatHalfDayLabel, formatLeaveDays } from "@/modules/leave/calculator";
import { getPortalSummaryForActor } from "@/modules/leave/service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

const REQUEST_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  PENDING: {
    label: "Awaiting approval",
    cls: "bg-warn-bg text-warn-text border-warn-dot/25",
  },
  APPROVED: {
    label: "Approved",
    cls: "bg-ok-bg text-ok-text border-ok-dot/25",
  },
  REJECTED: {
    label: "Declined",
    cls: "bg-err-bg text-err-text border-err-dot/25",
  },
  WITHDRAWN: {
    label: "Withdrawn",
    cls: "bg-surface-container text-slate-700 border-outline-soft",
  },
  CANCEL_REQUESTED: {
    label: "Cancellation pending",
    cls: "bg-warn-bg text-warn-text border-warn-dot/25",
  },
  CANCELLED: {
    label: "Cancelled",
    cls: "bg-surface-container text-slate-700 border-outline-soft",
  },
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
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {summary.linked && summary.employee
                ? `Hi, ${summary.employee.fullName.split(" ")[0]}`
                : "My Portal"}
            </h1>
            <p className="text-sm text-slate-600">
              {summary.linked && summary.employee
                ? `${summary.employee.workplaceName} · ${summary.employee.jobTitle ?? summary.employee.employeeCode}`
                : "Your schedule, attendance, leave balance, and upcoming holidays."}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/help#employees"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-outline-soft bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-surface-container"
            >
              How to use
            </Link>
            <Link
              href="/leave#request-leave"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-95"
            >
              Request leave
            </Link>
            <Link
              href="/attendance"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-outline-soft bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-surface-container"
            >
              Clock in / out
            </Link>
          </div>
        </header>

        {!summary.linked ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            This account isn&apos;t linked to an active staff profile yet. You can manage staff schedules, leave approvals, and settings from the navigation menu.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            <div className="space-y-5 lg:col-span-5">
            {/* Today's attendance banner */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Today&apos;s status
                  </p>
                  <p className="mt-0.5 text-base font-semibold text-slate-900">
                    {summary.openSession
                      ? summary.openSession.hasUnclosedBreak
                        ? "On break"
                        : "Clocked in"
                      : "Not clocked in yet"}
                  </p>
                </div>
                <Link
                  href="/attendance"
                  className="text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  Open attendance →
                </Link>
              </div>
            </section>

            {/* Leave balances */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Leave balance
                </h2>
                <Link
                  href="/leave"
                  className="text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  View history →
                </Link>
              </div>
              {summary.leaveBalances.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No leave types configured yet.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {summary.leaveBalances.map((lb) => (
                    <div
                      key={lb.leaveTypeId}
                      className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                    >
                      <p className="text-xs font-medium text-slate-600">
                        {lb.name}
                      </p>
                      <p className="mt-1 text-xl font-bold text-slate-900">
                        {lb.isPaid ? formatLeaveDays(lb.availableHundredths) : "Unpaid"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Pending: {formatLeaveDays(lb.pendingHundredths)} · Used:{" "}
                        {formatLeaveDays(lb.usedHundredths)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            </div>
            <div className="space-y-5 lg:col-span-7">
            {/* Upcoming 7-day schedule with approved leave */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Next 7 days
                </h2>
                <Link
                  href="/schedule"
                  className="text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Full schedule →
                </Link>
              </div>
              <div className="mt-3 divide-y divide-slate-100">
                {summary.upcomingSchedule.map((day) => (
                  <div
                    key={day.date}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div>
                      <p className="font-medium text-slate-900">{day.date}</p>
                      <p className="text-xs text-slate-500">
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
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          day.approvedLeave.isPaid
                            ? "border-teal-200 bg-teal-50 text-teal-800"
                            : "border-slate-200 bg-slate-100 text-slate-700"
                        }`}
                      >
                        {formatHalfDayLabel(day.approvedLeave.halfDaySession)} ·{" "}
                        {day.approvedLeave.leaveTypeName}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Recent attendance & partial-shift reconciliation */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                Recent attendance
              </h2>
              {summary.recentDailyRecords.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No attendance records yet.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {summary.recentDailyRecords.map((rec) => (
                    <div key={rec.id} className="py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {rec.workDate}
                        </span>
                        <span className="font-medium text-slate-700">
                          {formatDurationMinutes(rec.netWorkingMinutes)} worked
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-600">
                        {rec.employeeStatusMessage}
                      </p>
                      {rec.approvedLeave && (
                        <p className="mt-1 inline-block rounded border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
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

            {/* Open & recent leave requests */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                My leave requests
              </h2>
              {summary.recentRequests.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  You haven&apos;t submitted any leave requests yet.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {summary.recentRequests.map((req) => {
                    const st = REQUEST_STATUS_LABELS[req.status] ?? {
                      label: req.status,
                      cls: "bg-slate-100 text-slate-700 border-slate-200",
                    };
                    return (
                      <div
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {req.leaveTypeName} · {formatLeaveDays(req.totalHundredths)}
                          </p>
                          <p className="text-slate-500">
                            {req.startDate === req.endDate
                              ? req.startDate
                              : `${req.startDate}–${req.endDate}`}{" "}
                            · {formatHalfDayLabel(req.halfDaySession)}
                          </p>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-medium ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Upcoming holidays */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                Upcoming holidays
              </h2>
              {summary.upcomingHolidays.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No holidays scheduled in the next 60 days.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {summary.upcomingHolidays.map((h) => (
                    <div
                      key={h.id}
                      className="flex items-center justify-between py-2 text-xs"
                    >
                      <span className="font-medium text-slate-900">{h.name}</span>
                      <span className="text-slate-500">{h.date}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
