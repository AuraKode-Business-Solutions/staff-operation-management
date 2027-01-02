"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HalfDaySession } from "@prisma/client";
import { formatDurationMinutes } from "@/modules/attendance/calculator";
import { formatHalfDayLabel, formatLeaveDays } from "@/modules/leave/calculator";
import { StatusTag } from "@/components/editorial-ui";
import { useInboxContext } from "@/components/use-live-inbox";

interface ReviewQueueItem {
  id: string;
  requestType: string;
  workDate: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedMinutes: number | null;
  employeeNote: string;
  decisionNote: string | null;
  reviewedAt: string | null;
  isUnread?: boolean;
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

interface LeaveInboxItem {
  id: string;
  startDate: string;
  endDate: string;
  halfDaySession: HalfDaySession;
  totalHundredths: number;
  reason: string;
  status:
    | "PENDING"
    | "APPROVED"
    | "REJECTED"
    | "WITHDRAWN"
    | "CANCEL_REQUESTED"
    | "CANCELLED";
  decisionNote: string | null;
  cancelReason: string | null;
  reviewedAt: string | null;
  employeeName: string;
  employeeCode: string;
  workplaceName: string;
  leaveTypeName: string;
  isPaid: boolean;
  reviewedByName: string | null;
  balanceAvailableHundredths: number | null;
  isUnread?: boolean;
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

type UnifiedInboxRow =
  | {
      key: string;
      kind: "ATTENDANCE";
      id: string;
      employeeName: string;
      workplaceName: string;
      dateLabel: string;
      titleLabel: string;
      statusGroup: "PENDING" | "APPROVED" | "REJECTED" | "OTHER";
      statusLabel: string;
      statusTone: "ok" | "warn" | "err" | "neutral";
      isUnread: boolean;
      raw: ReviewQueueItem;
    }
  | {
      key: string;
      kind: "LEAVE";
      id: string;
      employeeName: string;
      workplaceName: string;
      dateLabel: string;
      titleLabel: string;
      statusGroup: "PENDING" | "APPROVED" | "REJECTED" | "OTHER";
      statusLabel: string;
      statusTone: "ok" | "warn" | "err" | "neutral";
      isUnread: boolean;
      raw: LeaveInboxItem;
    };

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

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export function AttendanceReviewClient(props: {
  requests: ReviewQueueItem[];
  leaveRequests?: LeaveInboxItem[];
  dailyRecords: TeamDailyItem[];
  history: TeamPunchItem[];
}) {
  const {
    version,
    connected,
    unreadCount,
    unreadByEntityKey,
    markItemRead,
    markAllRead,
    refreshSummary,
  } = useInboxContext();

  const [requests, setRequests] = useState<ReviewQueueItem[]>(() =>
    dedupeById(props.requests),
  );
  const [leaveRequests, setLeaveRequests] = useState<LeaveInboxItem[]>(() =>
    dedupeById(props.leaveRequests ?? []),
  );
  const [dailyRecords, setDailyRecords] = useState<TeamDailyItem[]>(
    props.dailyRecords,
  );
  const [history, setHistory] = useState<TeamPunchItem[]>(props.history);

  const [tab, setTab] = useState<"queue" | "daily" | "history">("queue");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "ATTENDANCE" | "LEAVE">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    const pendingAtt = props.requests.find((r) => r.status === "PENDING");
    if (pendingAtt) return `attendance_review_request:${pendingAtt.id}`;
    const pendingLeave = (props.leaveRequests ?? []).find(
      (l) => l.status === "PENDING" || l.status === "CANCEL_REQUESTED",
    );
    if (pendingLeave) return `leave_request:${pendingLeave.id}`;
    if (props.requests[0]) return `attendance_review_request:${props.requests[0].id}`;
    if (props.leaveRequests?.[0]) return `leave_request:${props.leaveRequests[0].id}`;
    return null;
  });

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchInFlight = useRef(false);
  const fetchQueued = useRef(false);

  const fetchInbox = useCallback(async () => {
    if (fetchInFlight.current) {
      fetchQueued.current = true;
      return;
    }
    fetchInFlight.current = true;
    try {
      const res = await fetch("/api/v1/inbox", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as {
        requests?: ReviewQueueItem[];
        leaveRequests?: LeaveInboxItem[];
        dailyRecords?: TeamDailyItem[];
        history?: TeamPunchItem[];
      };
      if (Array.isArray(body.requests)) setRequests(dedupeById(body.requests));
      if (Array.isArray(body.leaveRequests))
        setLeaveRequests(dedupeById(body.leaveRequests));
      if (Array.isArray(body.dailyRecords)) setDailyRecords(body.dailyRecords);
      if (Array.isArray(body.history)) setHistory(body.history);
    } catch {
      // Transient fetch failure; next SSE event/reconnect/focus will resync.
    } finally {
      fetchInFlight.current = false;
      if (fetchQueued.current) {
        fetchQueued.current = false;
        void fetchInbox();
      }
    }
  }, []);

  // Live updates: refetch authorized inbox whenever SSE bus emits a change, reconnects, or regains focus.
  useEffect(() => {
    if (version === 0) return;
    void fetchInbox();
  }, [version, fetchInbox]);

  const unifiedRows = useMemo<UnifiedInboxRow[]>(() => {
    const rows: UnifiedInboxRow[] = [];

    for (const r of requests) {
      const key = `attendance_review_request:${r.id}`;
      const isUnread =
        version > 0 ? Boolean(unreadByEntityKey[key]) : Boolean(r.isUnread);
      rows.push({
        key,
        kind: "ATTENDANCE",
        id: r.id,
        employeeName: r.employee.fullName,
        workplaceName: r.workplace.name,
        dateLabel: r.workDate,
        titleLabel:
          (REQUEST_LABELS[r.requestType] ?? r.requestType) +
          (r.requestedMinutes !== null
            ? ` · ${formatDurationMinutes(r.requestedMinutes)}`
            : ""),
        statusGroup:
          r.status === "PENDING"
            ? "PENDING"
            : r.status === "APPROVED"
              ? "APPROVED"
              : "REJECTED",
        statusLabel:
          r.status === "PENDING"
            ? "Pending"
            : r.status === "APPROVED"
              ? "Approved"
              : "Declined",
        statusTone:
          r.status === "PENDING"
            ? "warn"
            : r.status === "APPROVED"
              ? "ok"
              : "err",
        isUnread,
        raw: r,
      });
    }

    for (const l of leaveRequests) {
      const key = `leave_request:${l.id}`;
      const isUnread =
        version > 0 ? Boolean(unreadByEntityKey[key]) : Boolean(l.isUnread);
      const isPending =
        l.status === "PENDING" || l.status === "CANCEL_REQUESTED";
      rows.push({
        key,
        kind: "LEAVE",
        id: l.id,
        employeeName: l.employeeName,
        workplaceName: l.workplaceName,
        dateLabel:
          l.startDate === l.endDate ? l.startDate : `${l.startDate} → ${l.endDate}`,
        titleLabel: `${l.leaveTypeName} · ${formatLeaveDays(l.totalHundredths)} · ${formatHalfDayLabel(l.halfDaySession)}`,
        statusGroup: isPending
          ? "PENDING"
          : l.status === "APPROVED"
            ? "APPROVED"
            : l.status === "REJECTED"
              ? "REJECTED"
              : "OTHER",
        statusLabel:
          l.status === "PENDING"
            ? "Pending"
            : l.status === "CANCEL_REQUESTED"
              ? "Cancellation requested"
              : l.status === "APPROVED"
                ? "Approved"
                : l.status === "REJECTED"
                  ? "Declined"
                  : l.status === "WITHDRAWN"
                    ? "Withdrawn"
                    : "Cancelled",
        statusTone: isPending
          ? "warn"
          : l.status === "APPROVED"
            ? "ok"
            : l.status === "REJECTED"
              ? "err"
              : "neutral",
        isUnread,
        raw: l,
      });
    }

    // Sort: pending/unread first so new requests immediately appear at the top of the queue.
    return rows.sort((a, b) => {
      if (a.statusGroup === "PENDING" && b.statusGroup !== "PENDING") return -1;
      if (b.statusGroup === "PENDING" && a.statusGroup !== "PENDING") return 1;
      if (a.isUnread && !b.isUnread) return -1;
      if (b.isUnread && !a.isUnread) return 1;
      return b.dateLabel.localeCompare(a.dateLabel);
    });
  }, [requests, leaveRequests, unreadByEntityKey, version]);

  const pendingCount = unifiedRows.filter((r) => r.statusGroup === "PENDING").length;

  const filteredRows = useMemo(() => {
    return unifiedRows.filter((r) => {
      if (typeFilter !== "ALL" && r.kind !== typeFilter) return false;
      if (statusFilter !== "ALL" && r.statusGroup !== statusFilter) return false;
      return true;
    });
  }, [unifiedRows, typeFilter, statusFilter]);

  // Keep user's currently open request selected across live updates whenever it remains in the list.
  const selected =
    filteredRows.find((r) => r.key === selectedKey) ??
    unifiedRows.find((r) => r.key === selectedKey) ??
    filteredRows[0] ??
    null;

  async function handleSelectRow(row: UnifiedInboxRow) {
    setSelectedKey(row.key);
    setError(null);
    if (row.isUnread) {
      const entityType =
        row.kind === "LEAVE" ? "leave_request" : "attendance_review_request";
      await markItemRead(entityType, row.id);
    }
  }

  async function handleExplicitMarkRead(row: UnifiedInboxRow) {
    const entityType =
      row.kind === "LEAVE" ? "leave_request" : "attendance_review_request";
    await markItemRead(entityType, row.id);
  }

  async function handleAttendanceDecision(
    item: ReviewQueueItem,
    decision: "APPROVE" | "REJECT",
  ) {
    const rowKey = `attendance_review_request:${item.id}`;
    const decisionNote = (notes[rowKey] ?? "").trim();
    if (decisionNote.length < 2) {
      setError("Add a brief reason before saving your decision.");
      return;
    }
    const minStr = minutes[rowKey];
    const approvedMinutes =
      minStr !== undefined && minStr.trim() !== ""
        ? Number(minStr)
        : item.requestedMinutes;

    setBusyKey(rowKey);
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
      await Promise.all([fetchInbox(), refreshSummary()]);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleLeaveDecision(
    item: LeaveInboxItem,
    decision: "APPROVE" | "REJECT" | "APPROVE_CANCEL" | "REJECT_CANCEL",
  ) {
    const rowKey = `leave_request:${item.id}`;
    const decisionNote = (notes[rowKey] ?? "").trim();
    if (
      (decision === "REJECT" || decision === "REJECT_CANCEL") &&
      decisionNote.length < 2
    ) {
      setError("Add a brief reason before declining this request.");
      return;
    }

    setBusyKey(rowKey);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/leave/requests/${item.id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision,
          decisionNote: decisionNote || undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not save leave decision.");
        return;
      }
      setNotice(
        decision === "APPROVE"
          ? "Leave request approved and balance updated."
          : decision === "APPROVE_CANCEL"
            ? "Cancellation approved and balance restored."
            : decision === "REJECT_CANCEL"
              ? "Cancellation declined; leave stays approved."
              : "Leave request declined.",
      );
      await Promise.all([
        markItemRead("leave_request", item.id),
        fetchInbox(),
        refreshSummary(),
      ]);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
              Inbox &amp; attendance reviews
            </h1>
            <span
              data-testid="inbox-live-indicator"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                connected
                  ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-text)]"
                  : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  connected ? "bg-[var(--color-ok-dot)]" : "bg-[var(--text-muted)]"
                }`}
              />
              {connected ? "Live" : "Syncing"}
            </span>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Review leave requests, missed punches, break fixes, location checks,
            and overtime in real time without refreshing.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Inbox sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-white border border-[var(--border)] p-1 text-xs font-semibold"
        >
          {(
            [
              {
                id: "queue",
                label: `Inbox (${pendingCount > 0 ? `${pendingCount} pending` : unifiedRows.length})`,
              },
              { id: "daily", label: `Daily hours (${dailyRecords.length})` },
              { id: "history", label: `Punch log (${history.length})` },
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

      {/* TAB: Unified Live Split Queue + Sticky Decision Workspace */}
      {tab === "queue" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: `All (${unifiedRows.length})` },
                  { id: "PENDING", label: `Pending (${pendingCount})` },
                  {
                    id: "APPROVED",
                    label: `Approved (${unifiedRows.filter((r) => r.statusGroup === "APPROVED").length})`,
                  },
                  {
                    id: "REJECTED",
                    label: `Declined (${unifiedRows.filter((r) => r.statusGroup === "REJECTED").length})`,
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

              <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden="true" />

              {(
                [
                  { id: "ALL", label: "All types" },
                  { id: "ATTENDANCE", label: "Attendance" },
                  { id: "LEAVE", label: "Leave" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={typeFilter === t.id}
                  onClick={() => setTypeFilter(t.id)}
                  className={`rounded-[8px] border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    typeFilter === t.id
                      ? "border-[var(--color-brand-indigo-border)] bg-white text-[var(--accent)]"
                      : "border-transparent bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                Mark all read ({unreadCount})
              </button>
            )}
          </div>

          {filteredRows.length === 0 ? (
            <div className="keka-card border-dashed px-6 py-12 text-center text-sm text-[var(--text-secondary)]">
              No requests match these filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
              {/* Left queue list */}
              <ul
                aria-label="Attendance review queue"
                className="lg:col-span-5 space-y-2.5 min-w-0"
              >
                {filteredRows.map((row) => {
                  const active = selected?.key === row.key;
                  return (
                    <li key={row.key}>
                      <button
                        type="button"
                        data-testid={`inbox-row-${row.id}`}
                        onClick={() => void handleSelectRow(row)}
                        className={`w-full text-left keka-card p-4 transition-all ${
                          active
                            ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[#FAFBFF]"
                            : row.isUnread
                              ? "border-[var(--color-brand-indigo-border)] bg-[#F7F8FF] hover:border-[var(--accent)]"
                              : "hover:border-[var(--color-brand-indigo-border)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-bold text-[var(--accent)]">
                              {initials(row.employeeName)}
                            </span>
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--text-primary)] truncate">
                                <span className="truncate">{row.employeeName}</span>
                                {row.isUnread && (
                                  <span
                                    data-testid={`inbox-new-${row.id}`}
                                    className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.04em] text-white"
                                  >
                                    New
                                  </span>
                                )}
                              </p>
                              <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                                {row.workplaceName} · {row.dateLabel}
                              </p>
                            </div>
                          </div>
                          <StatusTag tone={row.statusTone} dot>
                            {row.statusLabel}
                          </StatusTag>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[var(--text-secondary)]">
                            {row.kind === "LEAVE" ? "Leave · " : ""}
                            {row.titleLabel}
                          </span>
                          {row.kind === "ATTENDANCE" &&
                            row.raw.punchEvent?.distanceMeters !== null &&
                            row.raw.punchEvent?.distanceMeters !== undefined && (
                              <span className="font-mono text-[11px] text-[var(--text-muted)] tnum">
                                {row.raw.punchEvent.distanceMeters} m away
                              </span>
                            )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {/* Right sticky decision workspace */}
              {selected && selected.kind === "ATTENDANCE" && (
                <section
                  aria-label="Selected attendance request"
                  className="lg:col-span-7 lg:sticky lg:top-20 keka-card p-5 space-y-5 min-w-0"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        {REQUEST_LABELS[selected.raw.requestType] ?? selected.raw.requestType}
                      </p>
                      <h2 className="mt-0.5 text-[20px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                        {selected.raw.employee.fullName}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {selected.raw.workplace.name} · Work date{" "}
                        <span className="font-mono">{selected.raw.workDate}</span>
                        {selected.raw.requestedMinutes !== null
                          ? ` · Requested ${formatDurationMinutes(selected.raw.requestedMinutes)}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {selected.isUnread && (
                        <button
                          type="button"
                          onClick={() => void handleExplicitMarkRead(selected)}
                          className="rounded-[7px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[#E0E7FF]"
                        >
                          Mark read
                        </button>
                      )}
                      <StatusTag tone={selected.statusTone} dot>
                        {selected.statusLabel}
                      </StatusTag>
                    </div>
                  </div>

                  <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      Employee note
                    </p>
                    <p className="mt-1 text-sm text-[var(--text-primary)]">
                      {selected.raw.employeeNote}
                    </p>
                  </div>

                  {selected.raw.punchEvent && (
                    <div className="rounded-[10px] border border-[var(--color-info-border)] bg-[var(--info-bg)] p-4 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--info-text)]">
                        Original punch (preserved untouched)
                      </p>
                      <dl className="grid gap-3 text-xs sm:grid-cols-3">
                        <div>
                          <dt className="text-[var(--info-text)]/80">Direction &amp; time</dt>
                          <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tnum">
                            {selected.raw.punchEvent.direction === "CLOCK_IN"
                              ? "Clock in"
                              : "Clock out"}{" "}
                            ·{" "}
                            {new Date(selected.raw.punchEvent.punchedAt).toLocaleString([], {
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
                            {LOCATION_STATUS_LABELS[selected.raw.punchEvent.locationStatus] ??
                              selected.raw.punchEvent.locationStatus}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--info-text)]/80">Distance / accuracy</dt>
                          <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tnum">
                            {selected.raw.punchEvent.distanceMeters !== null
                              ? `${selected.raw.punchEvent.distanceMeters} m`
                              : "—"}
                            {selected.raw.punchEvent.accuracyMeters !== null
                              ? ` (±${Math.round(selected.raw.punchEvent.accuracyMeters)} m)`
                              : ""}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}

                  {selected.raw.status === "PENDING" ? (
                    <div className="space-y-4 border-t border-[var(--border)] pt-4">
                      {(selected.raw.requestType === "BREAK_CORRECTION" ||
                        selected.raw.requestType === "OVERTIME_APPROVAL") && (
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
                              minutes[selected.key] ??
                              (selected.raw.requestedMinutes !== null
                                ? String(selected.raw.requestedMinutes)
                                : "")
                            }
                            onChange={(e) =>
                              setMinutes((prev) => ({
                                ...prev,
                                [selected.key]: e.target.value,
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
                          value={notes[selected.key] ?? ""}
                          onChange={(e) =>
                            setNotes((prev) => ({
                              ...prev,
                              [selected.key]: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busyKey === selected.key}
                          onClick={() =>
                            void handleAttendanceDecision(selected.raw, "APPROVE")
                          }
                          className="inline-flex h-[40px] flex-1 sm:flex-none items-center justify-center rounded-[8px] bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                        >
                          Approve &amp; update hours
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === selected.key}
                          onClick={() =>
                            void handleAttendanceDecision(selected.raw, "REJECT")
                          }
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
                          {selected.raw.reviewedBy?.displayName ?? "Reviewer"}
                        </strong>
                        {selected.raw.reviewedAt
                          ? ` on ${new Date(selected.raw.reviewedAt).toLocaleString()}`
                          : ""}
                      </p>
                      {selected.raw.decisionNote && (
                        <p className="mt-1.5 italic text-[var(--text-primary)]">
                          &ldquo;{selected.raw.decisionNote}&rdquo;
                        </p>
                      )}
                    </div>
                  )}
                </section>
              )}

              {selected && selected.kind === "LEAVE" && (
                <section
                  aria-label="Selected leave request"
                  className="lg:col-span-7 lg:sticky lg:top-20 keka-card p-5 space-y-5 min-w-0"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                        Leave request · {selected.raw.leaveTypeName}
                      </p>
                      <h2 className="mt-0.5 text-[20px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                        {selected.raw.employeeName}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {selected.raw.workplaceName} · {selected.dateLabel} ·{" "}
                        {formatLeaveDays(selected.raw.totalHundredths)} ·{" "}
                        {formatHalfDayLabel(selected.raw.halfDaySession)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {selected.isUnread && (
                        <button
                          type="button"
                          onClick={() => void handleExplicitMarkRead(selected)}
                          className="rounded-[7px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[#E0E7FF]"
                        >
                          Mark read
                        </button>
                      )}
                      <StatusTag tone={selected.statusTone} dot>
                        {selected.statusLabel}
                      </StatusTag>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Employee note
                      </p>
                      <p className="mt-1 text-sm text-[var(--text-primary)]">
                        {selected.raw.reason}
                      </p>
                    </div>
                    <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Remaining balance
                      </p>
                      <p className="mt-1 text-[18px] font-bold text-[var(--text-primary)] tnum">
                        {selected.raw.isPaid &&
                        selected.raw.balanceAvailableHundredths !== null
                          ? formatLeaveDays(selected.raw.balanceAvailableHundredths)
                          : "Unpaid"}
                      </p>
                    </div>
                  </div>

                  {(selected.raw.status === "PENDING" ||
                    selected.raw.status === "CANCEL_REQUESTED") && (
                    <div className="space-y-4 border-t border-[var(--border)] pt-4">
                      <div>
                        <label
                          htmlFor="leave-review-note"
                          className="block text-xs font-semibold text-[var(--text-secondary)]"
                        >
                          Decision note
                        </label>
                        <textarea
                          id="leave-review-note"
                          rows={2}
                          placeholder="Optional to approve, required when declining…"
                          value={notes[selected.key] ?? ""}
                          onChange={(e) =>
                            setNotes((prev) => ({
                              ...prev,
                              [selected.key]: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyKey === selected.key}
                            onClick={() =>
                              void handleLeaveDecision(
                                selected.raw,
                                selected.raw.status === "CANCEL_REQUESTED"
                                  ? "APPROVE_CANCEL"
                                  : "APPROVE",
                              )
                            }
                            className="inline-flex h-[40px] items-center justify-center rounded-[8px] bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                          >
                            {selected.raw.status === "CANCEL_REQUESTED"
                              ? "Approve cancellation"
                              : "Approve leave"}
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === selected.key}
                            onClick={() =>
                              void handleLeaveDecision(
                                selected.raw,
                                selected.raw.status === "CANCEL_REQUESTED"
                                  ? "REJECT_CANCEL"
                                  : "REJECT",
                              )
                            }
                            className="inline-flex h-[40px] items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                        <Link
                          href="/leave"
                          className="text-xs font-semibold text-[var(--accent)] hover:underline"
                        >
                          View full branch coverage →
                        </Link>
                      </div>
                    </div>
                  )}

                  {selected.raw.status !== "PENDING" &&
                    selected.raw.status !== "CANCEL_REQUESTED" && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                        <div>
                          <p className="font-semibold text-[var(--text-primary)]">
                            {selected.statusLabel}
                          </p>
                          <p className="mt-0.5">
                            {selected.raw.reviewedByName
                              ? `Decided by ${selected.raw.reviewedByName}`
                              : "Updated"}
                            {selected.raw.decisionNote
                              ? ` — "${selected.raw.decisionNote}"`
                              : ""}
                          </p>
                        </div>
                        <Link
                          href="/leave"
                          className="font-semibold text-[var(--accent)] hover:underline"
                        >
                          Open in Leave →
                        </Link>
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
              {dailyRecords.map((d) => (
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
                    <StatusTag tone={d.status === "FINAL" ? "ok" : "warn"} dot>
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
              {history.map((e) => (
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
