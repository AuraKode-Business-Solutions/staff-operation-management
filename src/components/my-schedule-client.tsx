"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatShortDate } from "@/modules/rosters/time";
import { StatusTag } from "@/components/editorial-ui";

interface MyAssignment {
  id: string;
  shiftAssignmentId: string | null;
  workDate: string;
  kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
  shiftName: string | null;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  crossesMidnight: boolean;
  timezone: string;
  revisionNumber: number;
  workplace: { name: string; code: string; timezone: string };
  roster: { name: string };
}

interface SwapCandidate {
  id: string;
  shiftAssignmentId: string | null;
  workDate: string;
  shiftName: string | null;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  employee: { id: string; fullName: string };
}

interface HolidayItem {
  id: string;
  holidayDate: string;
  name: string;
}

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  status: "UNREAD" | "READ";
  createdAt: string;
}

interface MySwapItem {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reason: string;
  requesterEmployee: { fullName: string };
  targetEmployee: { fullName: string };
  requesterAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
  };
  targetAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
  };
}

function isoOnly(v: string): string {
  return v.slice(0, 10);
}

export function MyScheduleClient(props: {
  employeeName: string | null;
  assignments: MyAssignment[];
  holidays: HolidayItem[];
  swapCandidates: SwapCandidate[];
  swaps: MySwapItem[];
  notifications: NotificationItem[];
  shiftsEnabled: boolean;
}) {
  const router = useRouter();
  const [notifications, setNotifications] = useState(props.notifications);
  const myShiftAssignments = props.assignments.filter(
    (a) => a.kind === "SHIFT" && a.shiftAssignmentId,
  );

  const [myAsgnId, setMyAsgnId] = useState(
    myShiftAssignments[0]?.shiftAssignmentId ?? "",
  );
  const [targetAsgnId, setTargetAsgnId] = useState(
    props.swapCandidates[0]?.shiftAssignmentId ?? "",
  );
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const unread = notifications.filter((n) => n.status === "UNREAD");

  async function handleMarkRead(id: string) {
    const res = await fetch(`/api/v1/notifications/${id}/read`, {
      method: "POST",
    });
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, status: "READ" } : n)),
      );
    }
  }

  async function handleSwapSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/swaps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requesterAssignmentId: myAsgnId,
          targetAssignmentId: targetAsgnId,
          reason: reason.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not send swap request.");
        return;
      }
      setReason("");
      setNotice("Swap request sent to your manager for approval.");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  if (!props.employeeName) {
    return (
      <div className="keka-card p-8 text-center">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          My schedule
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Your login isn&apos;t linked to a staff profile yet. Ask your manager
          to invite your email to a staff record.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            My schedule
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Published shifts and days off for {props.employeeName}. Draft
            schedules stay private until your manager publishes them.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className="rounded-[8px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-[var(--accent)] tnum">
            {myShiftAssignments.length} upcoming shift
            {myShiftAssignments.length === 1 ? "" : "s"}
          </span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT: Published Shift Schedule (7 cols on desktop) */}
        <section className="lg:col-span-7 space-y-3 min-w-0">
          {props.assignments.length === 0 ? (
            <div className="keka-card border-dashed px-6 py-12 text-center">
              <p className="text-base font-semibold text-[var(--text-primary)]">
                Nothing published yet
              </p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                When your manager publishes a schedule, your shifts and days off
                will appear here.
              </p>
            </div>
          ) : (
            <div className="keka-card overflow-hidden divide-y divide-[var(--border)]">
              <div className="bg-[var(--surface-subtle)] px-5 py-3 flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Published shifts &amp; days off
                </h2>
                <span className="text-[11px] font-medium text-[var(--text-muted)] tnum">
                  {props.assignments.length} day
                  {props.assignments.length === 1 ? "" : "s"}
                </span>
              </div>

              {props.assignments.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[var(--surface-subtle)] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-medium text-[var(--text-muted)] tnum">
                      {formatShortDate(isoOnly(a.workDate))} · {isoOnly(a.workDate)}
                    </p>
                    <p className="mt-0.5 text-[14.5px] font-semibold text-[var(--text-primary)]">
                      {a.kind === "WEEKLY_OFF"
                        ? "Weekly day off"
                        : a.shiftName ?? "Scheduled shift"}
                    </p>
                    {a.kind === "SHIFT" && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {a.workplace.name} · {a.timezone} · v{a.revisionNumber}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {a.crossesMidnight && (
                      <StatusTag tone="info">Overnight</StatusTag>
                    )}
                    {a.kind === "SHIFT" ? (
                      <span className="rounded-[8px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-3 py-1 font-mono text-xs font-semibold text-[var(--accent)] tnum">
                        {a.startTimeLocal}–{a.endTimeLocal}
                      </span>
                    ) : (
                      <StatusTag tone="neutral">Day off</StatusTag>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* RIGHT: Notifications, Holidays & Shift Swaps (5 cols sticky) */}
        <aside className="lg:col-span-5 lg:sticky lg:top-20 space-y-5 min-w-0">
          {/* Unread notifications */}
          {unread.length > 0 && (
            <section className="keka-card border-[var(--color-brand-indigo-border)] bg-[#FAFBFF] p-4 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                Schedule updates ({unread.length})
              </p>
              {unread.map((n) => (
                <div
                  key={n.id}
                  className="flex items-start justify-between gap-3 rounded-[9px] border border-[var(--border)] bg-white p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {n.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {n.body}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className="shrink-0 text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    Mark read
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* Upcoming Holidays */}
          {props.holidays.length > 0 && (
            <section className="keka-card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--warn-text)]">
                Upcoming holidays
              </p>
              <ul className="mt-2 divide-y divide-[var(--border)] text-xs">
                {props.holidays.map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <span className="font-semibold text-[var(--text-primary)]">
                      {h.name}
                    </span>
                    <span className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-0.5 font-medium text-[var(--warn-text)] tnum">
                      {formatShortDate(isoOnly(h.holidayDate))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Request Shift Swap */}
          {props.shiftsEnabled &&
            myShiftAssignments.length > 0 &&
            props.swapCandidates.length > 0 && (
              <form
                onSubmit={(e) => void handleSwapSubmit(e)}
                className="keka-card p-5 space-y-3"
              >
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Request a shift swap
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Trade one of your published shifts with a teammate. Your
                    manager approves before schedules update.
                  </p>
                </div>
                {error && (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
                  >
                    {error}
                  </div>
                )}
                {notice && (
                  <div
                    role="status"
                    className="rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-2 text-xs text-[var(--ok-text)]"
                  >
                    {notice}
                  </div>
                )}
                <div>
                  <label
                    htmlFor="swap-mine"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Your shift
                  </label>
                  <select
                    id="swap-mine"
                    value={myAsgnId}
                    onChange={(e) => setMyAsgnId(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                  >
                    {myShiftAssignments.map((a) => (
                      <option
                        key={a.shiftAssignmentId}
                        value={a.shiftAssignmentId!}
                      >
                        {formatShortDate(isoOnly(a.workDate))} — {a.shiftName} (
                        {a.startTimeLocal}–{a.endTimeLocal})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="swap-target"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Teammate&apos;s shift
                  </label>
                  <select
                    id="swap-target"
                    value={targetAsgnId}
                    onChange={(e) => setTargetAsgnId(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                  >
                    {props.swapCandidates.map((c) => (
                      <option
                        key={c.shiftAssignmentId}
                        value={c.shiftAssignmentId!}
                      >
                        {c.employee.fullName} ·{" "}
                        {formatShortDate(isoOnly(c.workDate))} — {c.shiftName} (
                        {c.startTimeLocal}–{c.endTimeLocal})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="swap-reason"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Reason
                  </label>
                  <input
                    id="swap-reason"
                    type="text"
                    required
                    placeholder="e.g. Family appointment"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-[40px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {submitting ? "Sending..." : "Request swap"}
                </button>
              </form>
            )}

          {/* My swap requests */}
          {props.swaps.length > 0 && (
            <section className="keka-card p-4">
              <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                Your swap requests
              </h2>
              <ul className="mt-2 divide-y divide-[var(--border)] text-xs">
                {props.swaps.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-start justify-between gap-2 py-2.5"
                  >
                    <div>
                      <p className="font-semibold text-[var(--text-primary)]">
                        {s.requesterEmployee.fullName} ⇄{" "}
                        {s.targetEmployee.fullName}
                      </p>
                      <p className="text-[var(--text-secondary)]">
                        {isoOnly(s.requesterAssignment.workDate)} ⇄{" "}
                        {isoOnly(s.targetAssignment.workDate)} · {s.reason}
                      </p>
                    </div>
                    <StatusTag
                      tone={
                        s.status === "APPROVED"
                          ? "ok"
                          : s.status === "REJECTED"
                            ? "err"
                            : "warn"
                      }
                    >
                      {s.status}
                    </StatusTag>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
