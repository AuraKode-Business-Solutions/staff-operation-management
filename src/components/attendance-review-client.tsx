"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatDurationMinutes } from "@/modules/attendance/calculator";

interface ReviewQueueItem {
  id: string;
  requestType: string;
  workDate: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedMinutes: number | null;
  employeeNote: string;
  decisionNote: string | null;
  reviewedAt: string | null;
  employee: { employeeCode: string; fullName: string };
  workplace: { name: string };
  punchEvent: {
    direction: "CLOCK_IN" | "CLOCK_OUT";
    punchedAt: string;
    locationStatus: string;
    distanceMeters: number | null;
    accuracyMeters: number | null;
    geofenceRadiusMeters: number | null;
    geofenceDecision: string;
    punchStatus: string;
    decisionReason: string;
  } | null;
  reviewedBy: { displayName: string } | null;
}

interface TeamDailyItem {
  id: string;
  sessionId: string;
  workDate: string;
  employee: { fullName: string; employeeCode: string };
  workplace: { name: string };
  shiftName: string | null;
  crossesMidnight: boolean;
  breakHandlingMode: string;
  presenceMinutes: number;
  actualBreakMinutes: number;
  fixedBreakMinutes: number;
  deductedBreakMinutes: number;
  netWorkingMinutes: number;
  isLate: boolean;
  lateMinutes: number;
  isEarlyDeparture: boolean;
  earlyDepartureMinutes: number;
  isMinimumHoursShort: boolean;
  potentialOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  hasUnclosedBreak: boolean;
  isIncomplete: boolean;
  status: "OPEN" | "FINAL" | "INCOMPLETE" | "NEEDS_REVIEW";
  exceptionReasons: string[];
  payableRegularMinutes: number;
  payableOvertimeMinutes: number;
  adjustmentCount: number;
}

interface TeamPunchItem {
  id: string;
  direction: "CLOCK_IN" | "CLOCK_OUT";
  punchedAt: string;
  workDate: string;
  punchStatus: "RECORDED" | "REJECTED" | "NEEDS_REVIEW";
  geofenceDecision: string;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  decisionReason: string;
  employee: { fullName: string; employeeCode: string };
  scheduledWorkplace: { name: string } | null;
  matchedWorkplace: { name: string } | null;
}

const REQUEST_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSED_CLOCK_OUT: "Missed clock-out",
  LOCATION_REVIEW: "Location review",
  UNSCHEDULED_PUNCH: "Unscheduled punch",
  BREAK_CORRECTION: "Break correction",
  OVERTIME_APPROVAL: "Overtime approval",
};

const BREAK_LABELS: Record<string, string> = {
  FIXED_DEDUCTION: "Fixed lunch",
  ACTUAL_PUNCHES: "Actual breaks",
  GREATER_OF_FIXED_OR_ACTUAL: "Higher of both",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  PENDING: "Waiting for review",
  APPROVED: "Approved",
  REJECTED: "Declined",
};

const DAILY_STATUS_LABELS: Record<string, string> = {
  OPEN: "In progress",
  FINAL: "Finalized",
  INCOMPLETE: "Incomplete",
  NEEDS_REVIEW: "Waiting for manager review",
};

const PUNCH_STATUS_LABELS: Record<string, string> = {
  RECORDED: "Recorded",
  REJECTED: "Rejected",
  NEEDS_REVIEW: "Waiting for manager review",
};

const LOCATION_STATUS_LABELS: Record<string, string> = {
  CAPTURED: "Location captured",
  DENIED: "Permission denied",
  UNAVAILABLE: "Location unavailable",
  SKIPPED: "Not required",
};

export function AttendanceReviewClient(props: {
  requests: ReviewQueueItem[];
  dailyRecords: TeamDailyItem[];
  history: TeamPunchItem[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"queue" | "daily" | "history">("queue");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingCount = props.requests.filter((r) => r.status === "PENDING").length;

  async function handleDecision(
    item: ReviewQueueItem,
    decision: "APPROVE" | "REJECT",
  ) {
    const decisionNote = (notes[item.id] ?? "").trim();
    if (decisionNote.length < 2) {
      setError("Add a brief reason before saving your decision.");
      return;
    }
    const minStr = minutes[item.id];
    const approvedMinutes =
      minStr !== undefined && minStr.trim() !== ""
        ? Number(minStr)
        : item.requestedMinutes;

    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = { decision, decisionNote };
      if (
        decision === "APPROVE" &&
        (item.requestType === "BREAK_CORRECTION" ||
          item.requestType === "OVERTIME_APPROVAL") &&
        typeof approvedMinutes === "number" &&
        Number.isFinite(approvedMinutes)
      ) {
        payload.approvedMinutes = approvedMinutes;
      }
      const res = await fetch(`/api/v1/attendance/requests/${item.id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not save review decision.");
        return;
      }
      setNotice(
        decision === "APPROVE"
          ? "Request approved and daily hours recalculated. Original events were kept intact."
          : "Request declined. Original events were kept intact.",
      );
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Attendance reviews &amp; working hours
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Approve missed punches, break fixes, location checks, and overtime.
            Every adjustment is logged separately so original events stay untouched.
          </p>
        </div>
        <a
          href="/help#managers"
          className="inline-flex min-h-[36px] items-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
        >
          How to use
        </a>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab("queue")}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${
            tab === "queue"
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Review queue{pendingCount > 0 ? ` (${pendingCount})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setTab("daily")}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${
            tab === "daily"
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Daily hours ({props.dailyRecords.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("history")}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${
            tab === "history"
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Punch log ({props.history.length})
        </button>
      </div>

      {/* TAB: Review queue */}
      {tab === "queue" && (
        <div className="space-y-3">
          {props.requests.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600">
              No attendance review requests right now.
            </div>
          ) : (
            props.requests.map((r) => (
              <div
                key={r.id}
                className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {r.employee.fullName}{" "}
                      <span className="font-normal text-slate-500">
                        ({r.workplace.name})
                      </span>
                    </p>
                    <p className="text-xs text-slate-600">
                      {REQUEST_LABELS[r.requestType] ?? r.requestType} · Work
                      date {r.workDate}
                      {r.requestedMinutes !== null
                        ? ` · Requested ${formatDurationMinutes(r.requestedMinutes)}`
                        : ""}
                    </p>
                  </div>
                  <span
                    className={`rounded-[var(--radius-control)] border px-2 py-0.5 text-[11px] font-semibold ${
                      r.status === "APPROVED"
                        ? "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]"
                        : r.status === "REJECTED"
                          ? "bg-[var(--err-bg)] text-[var(--err-text)] border-[var(--color-err-border)]"
                          : "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
                    }`}
                  >
                    {REVIEW_STATUS_LABELS[r.status] ?? r.status}
                  </span>
                </div>

                <p className="mt-2 text-xs text-slate-700">{r.employeeNote}</p>

                {r.punchEvent && (
                  <div className="mt-2 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">
                      Original punch (preserved):
                    </span>{" "}
                    {r.punchEvent.direction === "CLOCK_IN"
                      ? "Clock in"
                      : "Clock out"}{" "}
                    at{" "}
                    {new Date(r.punchEvent.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {LOCATION_STATUS_LABELS[r.punchEvent.locationStatus] ?? r.punchEvent.locationStatus}
                    {r.punchEvent.distanceMeters !== null
                      ? ` · ${r.punchEvent.distanceMeters} m`
                      : ""}
                    {r.punchEvent.accuracyMeters !== null
                      ? ` (±${Math.round(r.punchEvent.accuracyMeters)} m)`
                      : ""}
                  </div>
                )}

                {r.status === "PENDING" ? (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    {(r.requestType === "BREAK_CORRECTION" ||
                      r.requestType === "OVERTIME_APPROVAL") && (
                      <input
                        type="number"
                        min={0}
                        max={720}
                        placeholder="Approved mins"
                        value={
                          minutes[r.id] ??
                          (r.requestedMinutes !== null
                            ? String(r.requestedMinutes)
                            : "")
                        }
                        onChange={(e) =>
                          setMinutes((prev) => ({
                            ...prev,
                            [r.id]: e.target.value,
                          }))
                        }
                        className="w-32 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    )}
                    <input
                      type="text"
                      placeholder="Reason for decision (required)"
                      value={notes[r.id] ?? ""}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleDecision(r, "APPROVE")}
                      className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleDecision(r, "REJECT")}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Decided by {r.reviewedBy?.displayName ?? "Reviewer"}{" "}
                    {r.reviewedAt
                      ? `on ${new Date(r.reviewedAt).toLocaleString()}`
                      : ""}
                    {r.decisionNote ? ` — "${r.decisionNote}"` : ""}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB: Daily hours & exceptions */}
      {tab === "daily" && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Staff / Date
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Presence
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Break deducted
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Hours worked after breaks
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Overtime (candidate / approved)
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Status / Flags
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {props.dailyRecords.map((d) => (
                <tr key={d.id}>
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-900">
                      {d.employee.fullName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {d.workDate} · {d.workplace.name}
                      {d.crossesMidnight ? " · Overnight" : ""}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {d.isIncomplete
                      ? "Incomplete"
                      : formatDurationMinutes(d.presenceMinutes)}
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {d.isIncomplete
                      ? "—"
                      : `${formatDurationMinutes(d.deductedBreakMinutes)} (${BREAK_LABELS[d.breakHandlingMode] ?? d.breakHandlingMode})`}
                  </td>
                  <td className="px-3 py-2 font-semibold text-teal-800">
                    {d.isIncomplete
                      ? "—"
                      : formatDurationMinutes(d.netWorkingMinutes)}
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {formatDurationMinutes(d.potentialOvertimeMinutes)} /{" "}
                    <span className="font-semibold text-emerald-700">
                      {formatDurationMinutes(d.approvedOvertimeMinutes)}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-[var(--radius-control)] border px-2 py-0.5 text-[10px] font-semibold ${
                        d.status === "FINAL"
                          ? "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]"
                          : "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
                      }`}
                    >
                      {DAILY_STATUS_LABELS[d.status] ?? d.status}
                    </span>
                    {d.exceptionReasons.length > 0 && (
                      <p className="mt-1 text-[11px] text-slate-600">
                        {d.exceptionReasons.join(" · ")}
                      </p>
                    )}
                    {d.adjustmentCount > 0 && (
                      <p className="mt-0.5 text-[10px] text-teal-700">
                        {d.adjustmentCount} approved adjustment(s)
                      </p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB: Raw Punch Log */}
      {tab === "history" && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Staff
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Punch
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Branch
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Outcome
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Details
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {props.history.map((e) => (
                <tr key={e.id}>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {e.employee.fullName}
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {e.direction === "CLOCK_IN" ? "In" : "Out"} ·{" "}
                    {new Date(e.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {e.matchedWorkplace?.name ??
                      e.scheduledWorkplace?.name ??
                      "—"}
                  </td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                      {PUNCH_STATUS_LABELS[e.punchStatus] ?? e.punchStatus}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {e.decisionReason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
