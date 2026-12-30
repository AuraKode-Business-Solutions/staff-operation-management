"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatDurationMinutes } from "@/modules/attendance/calculator";
import { StatusTag } from "@/components/editorial-ui";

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
  NEEDS_REVIEW: "Waiting for review",
};

const PUNCH_STATUS_LABELS: Record<string, string> = {
  RECORDED: "Recorded",
  REJECTED: "Rejected",
  NEEDS_REVIEW: "Waiting for review",
};

const LOCATION_STATUS_LABELS: Record<string, string> = {
  CAPTURED: "Location captured",
  DENIED: "Permission denied",
  PERMISSION_DENIED: "Location permission denied",
  UNAVAILABLE: "Location unavailable",
  SKIPPED: "Not required",
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

export function AttendanceReviewClient(props: {
  requests: ReviewQueueItem[];
  dailyRecords: TeamDailyItem[];
  history: TeamPunchItem[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"queue" | "daily" | "history">("queue");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(
    () =>
      props.requests.find((r) => r.status === "PENDING")?.id ??
      props.requests[0]?.id ??
      null,
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingCount = props.requests.filter((r) => r.status === "PENDING").length;

  const filteredRequests = useMemo(() => {
    if (statusFilter === "ALL") return props.requests;
    return props.requests.filter((r) => r.status === statusFilter);
  }, [props.requests, statusFilter]);

  const selected =
    filteredRequests.find((r) => r.id === selectedId) ??
    filteredRequests[0] ??
    null;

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
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Attendance reviews &amp; working hours
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Approve missed punches, break fixes, location checks, and overtime.
            Original events stay preserved alongside every decision.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Attendance review sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-white border border-[var(--border)] p-1 text-xs font-semibold"
        >
          {(
            [
              {
                id: "queue",
                label: `Review queue (${pendingCount > 0 ? `${pendingCount} pending` : props.requests.length})`,
              },
              { id: "daily", label: `Daily hours (${props.dailyRecords.length})` },
              { id: "history", label: `Punch log (${props.history.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap transition-all ${
                tab === t.id
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]"
        >
          {notice}
        </div>
      )}

      {/* TAB: Split Queue + Sticky Decision Workspace */}
      {tab === "queue" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "ALL", label: `All (${props.requests.length})` },
                { id: "PENDING", label: `Waiting (${pendingCount})` },
                {
                  id: "APPROVED",
                  label: `Approved (${props.requests.filter((r) => r.status === "APPROVED").length})`,
                },
                {
                  id: "REJECTED",
                  label: `Declined (${props.requests.filter((r) => r.status === "REJECTED").length})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={statusFilter === f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`rounded-[8px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === f.id
                    ? "border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-white text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredRequests.length === 0 ? (
            <div className="keka-card border-dashed px-6 py-12 text-center text-sm text-[var(--text-secondary)]">
              No attendance review requests match this filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
              {/* Left queue list */}
              <ul
                aria-label="Attendance review queue"
                className="lg:col-span-5 space-y-2.5 min-w-0"
              >
                {filteredRequests.map((r) => {
                  const active = selected?.id === r.id;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(r.id)}
                        className={`w-full text-left keka-card p-4 transition-all ${
                          active
                            ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[#FAFBFF]"
                            : "hover:border-[var(--color-brand-indigo-border)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-bold text-[var(--accent)]">
                              {initials(r.employee.fullName)}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13.5px] font-semibold text-[var(--text-primary)] truncate">
                                {r.employee.fullName}
                              </p>
                              <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                                {r.workplace.name} · {r.workDate}
                              </p>
                            </div>
                          </div>
                          <StatusTag
                            tone={
                              r.status === "APPROVED"
                                ? "ok"
                                : r.status === "REJECTED"
                                  ? "err"
                                  : "warn"
                            }
                            dot
                          >
                            {REVIEW_STATUS_LABELS[r.status] ?? r.status}
                          </StatusTag>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[var(--text-secondary)]">
                            {REQUEST_LABELS[r.requestType] ?? r.requestType}
                            {r.requestedMinutes !== null
                              ? ` · ${formatDurationMinutes(r.requestedMinutes)}`
                              : ""}
                          </span>
                          {r.punchEvent?.distanceMeters !== null &&
                            r.punchEvent?.distanceMeters !== undefined && (
                              <span className="font-mono text-[11px] text-[var(--text-muted)] tnum">
                                {r.punchEvent.distanceMeters} m away
                              </span>
                            )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {/* Right sticky decision workspace */}
              {selected && (
                <section
                  aria-label="Selected attendance request"
                  className="lg:col-span-7 lg:sticky lg:top-20 keka-card p-5 space-y-5 min-w-0"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        {REQUEST_LABELS[selected.requestType] ?? selected.requestType}
                      </p>
                      <h2 className="mt-0.5 text-[20px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                        {selected.employee.fullName}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {selected.workplace.name} · Work date{" "}
                        <span className="font-mono">{selected.workDate}</span>
                        {selected.requestedMinutes !== null
                          ? ` · Requested ${formatDurationMinutes(selected.requestedMinutes)}`
                          : ""}
                      </p>
                    </div>
                    <StatusTag
                      tone={
                        selected.status === "APPROVED"
                          ? "ok"
                          : selected.status === "REJECTED"
                            ? "err"
                            : "warn"
                      }
                      dot
                    >
                      {REVIEW_STATUS_LABELS[selected.status] ?? selected.status}
                    </StatusTag>
                  </div>

                  {/* Employee explanation */}
                  <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      Employee note
                    </p>
                    <p className="mt-1 text-sm text-[var(--text-primary)]">
                      {selected.employeeNote}
                    </p>
                  </div>

                  {/* Original preserved punch details */}
                  {selected.punchEvent && (
                    <div className="rounded-[10px] border border-[var(--color-info-border)] bg-[var(--info-bg)] p-4 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--info-text)]">
                        Original punch (preserved untouched)
                      </p>
                      <dl className="grid gap-3 text-xs sm:grid-cols-3">
                        <div>
                          <dt className="text-[var(--info-text)]/80">Direction &amp; time</dt>
                          <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tnum">
                            {selected.punchEvent.direction === "CLOCK_IN"
                              ? "Clock in"
                              : "Clock out"}{" "}
                            ·{" "}
                            {new Date(selected.punchEvent.punchedAt).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--info-text)]/80">Location check</dt>
                          <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                            {LOCATION_STATUS_LABELS[selected.punchEvent.locationStatus] ??
                              selected.punchEvent.locationStatus}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--info-text)]/80">Distance / accuracy</dt>
                          <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tnum">
                            {selected.punchEvent.distanceMeters !== null
                              ? `${selected.punchEvent.distanceMeters} m`
                              : "—"}
                            {selected.punchEvent.accuracyMeters !== null
                              ? ` (±${Math.round(selected.punchEvent.accuracyMeters)} m)`
                              : ""}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}

                  {/* Decision form or historical outcome */}
                  {selected.status === "PENDING" ? (
                    <div className="space-y-4 border-t border-[var(--border)] pt-4">
                      {(selected.requestType === "BREAK_CORRECTION" ||
                        selected.requestType === "OVERTIME_APPROVAL") && (
                        <div>
                          <label
                            htmlFor="review-approved-mins"
                            className="block text-xs font-semibold text-[var(--text-secondary)]"
                          >
                            Minutes to approve
                          </label>
                          <input
                            id="review-approved-mins"
                            type="number"
                            min={0}
                            max={720}
                            value={
                              minutes[selected.id] ??
                              (selected.requestedMinutes !== null
                                ? String(selected.requestedMinutes)
                                : "")
                            }
                            onChange={(e) =>
                              setMinutes((prev) => ({
                                ...prev,
                                [selected.id]: e.target.value,
                              }))
                            }
                            className="mt-1 w-40 rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                          />
                        </div>
                      )}
                      <div>
                        <label
                          htmlFor="review-decision-note"
                          className="block text-xs font-semibold text-[var(--text-secondary)]"
                        >
                          Decision reason (required)
                        </label>
                        <textarea
                          id="review-decision-note"
                          rows={3}
                          placeholder="Add a brief reason explaining your decision…"
                          value={notes[selected.id] ?? ""}
                          onChange={(e) =>
                            setNotes((prev) => ({
                              ...prev,
                              [selected.id]: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busyId === selected.id}
                          onClick={() => void handleDecision(selected, "APPROVE")}
                          className="inline-flex h-[40px] flex-1 sm:flex-none items-center justify-center rounded-[8px] bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                        >
                          Approve &amp; update hours
                        </button>
                        <button
                          type="button"
                          disabled={busyId === selected.id}
                          onClick={() => void handleDecision(selected, "REJECT")}
                          className="inline-flex h-[40px] items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                      <p className="font-semibold text-[var(--text-primary)]">
                        Decision recorded
                      </p>
                      <p className="mt-1">
                        Decided by{" "}
                        <strong>
                          {selected.reviewedBy?.displayName ?? "Reviewer"}
                        </strong>
                        {selected.reviewedAt
                          ? ` on ${new Date(selected.reviewedAt).toLocaleString()}`
                          : ""}
                      </p>
                      {selected.decisionNote && (
                        <p className="mt-1.5 italic text-[var(--text-primary)]">
                          &ldquo;{selected.decisionNote}&rdquo;
                        </p>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: Daily hours & exceptions */}
      {tab === "daily" && (
        <div className="keka-card overflow-x-auto">
          <table className="min-w-full divide-y divide-[var(--border)] text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Staff / Date</th>
                <th className="px-3 py-3 text-left font-semibold">Presence</th>
                <th className="px-3 py-3 text-left font-semibold">Break deducted</th>
                <th className="px-3 py-3 text-left font-semibold">After breaks</th>
                <th className="px-3 py-3 text-left font-semibold">
                  Overtime (candidate / approved)
                </th>
                <th className="px-4 py-3 text-left font-semibold">Status / Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {props.dailyRecords.map((d) => (
                <tr key={d.id} className="hover:bg-[var(--surface-subtle)]">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {d.employee.fullName}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {d.workDate} · {d.workplace.name}
                      {d.crossesMidnight ? " · Overnight" : ""}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-[var(--text-secondary)] tnum">
                    {d.isIncomplete
                      ? "Incomplete"
                      : formatDurationMinutes(d.presenceMinutes)}
                  </td>
                  <td className="px-3 py-3 text-[var(--text-secondary)] tnum">
                    {d.isIncomplete
                      ? "—"
                      : `${formatDurationMinutes(d.deductedBreakMinutes)} (${BREAK_LABELS[d.breakHandlingMode] ?? d.breakHandlingMode})`}
                  </td>
                  <td className="px-3 py-3 font-semibold text-[var(--accent)] tnum">
                    {d.isIncomplete
                      ? "—"
                      : formatDurationMinutes(d.netWorkingMinutes)}
                  </td>
                  <td className="px-3 py-3 text-[var(--text-secondary)] tnum">
                    {formatDurationMinutes(d.potentialOvertimeMinutes)} /{" "}
                    <span className="font-semibold text-[var(--ok-text)]">
                      {formatDurationMinutes(d.approvedOvertimeMinutes)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusTag
                      tone={d.status === "FINAL" ? "ok" : "warn"}
                      dot
                    >
                      {DAILY_STATUS_LABELS[d.status] ?? d.status}
                    </StatusTag>
                    {d.exceptionReasons.length > 0 && (
                      <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        {d.exceptionReasons.join(" · ")}
                      </p>
                    )}
                    {d.adjustmentCount > 0 && (
                      <p className="mt-0.5 text-[10.5px] font-medium text-[var(--accent)]">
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
        <div className="keka-card overflow-x-auto">
          <table className="min-w-full divide-y divide-[var(--border)] text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Staff</th>
                <th className="px-3 py-3 text-left font-semibold">Punch</th>
                <th className="px-3 py-3 text-left font-semibold">Branch</th>
                <th className="px-3 py-3 text-left font-semibold">Outcome</th>
                <th className="px-4 py-3 text-left font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {props.history.map((e) => (
                <tr key={e.id} className="hover:bg-[var(--surface-subtle)]">
                  <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                    {e.employee.fullName}
                  </td>
                  <td className="px-3 py-3 text-[var(--text-secondary)] tnum whitespace-nowrap">
                    {e.direction === "CLOCK_IN" ? "In" : "Out"} ·{" "}
                    {new Date(e.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-3 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                    {e.matchedWorkplace?.name ??
                      e.scheduledWorkplace?.name ??
                      "—"}
                  </td>
                  <td className="px-3 py-3">
                    <StatusTag
                      tone={
                        e.punchStatus === "RECORDED"
                          ? "ok"
                          : e.punchStatus === "REJECTED"
                            ? "err"
                            : "warn"
                      }
                      dot
                    >
                      {PUNCH_STATUS_LABELS[e.punchStatus] ?? e.punchStatus}
                    </StatusTag>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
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
