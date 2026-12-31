"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  formatHalfDayLabel,
  formatLeaveDays,
} from "@/modules/leave/calculator";
import type {
  HalfDaySession,
  LeaveLedgerEntryType,
  LeaveRequestStatus,
} from "@prisma/client";
import { useInboxContext } from "@/components/use-live-inbox";

export interface LeaveTypeItem {
  id: string;
  code: string;
  name: string;
  isPaid: boolean;
  allowHalfDay: boolean;
  maxCarryoverHundredths: number;
  annualGrantHundredths: number;
  monthlyAccrualHundredths: number;
  requiresApproval: boolean;
  color: string;
  isActive: boolean;
}

export interface BalanceRow {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  workplaceId: string;
  workplaceName: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  allowHalfDay: boolean;
  grantedHundredths: number;
  usedHundredths: number;
  pendingHundredths: number;
  availableHundredths: number;
}

export interface LedgerRow {
  id: string;
  employeeName: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  isPaid: boolean;
  entryType: LeaveLedgerEntryType;
  deltaHundredths: number;
  effectiveDate: string;
  note: string;
  actorName: string;
}

export interface LeaveRequestRow {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  jobTitle: string | null;
  workplaceName: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  startDate: string;
  endDate: string;
  halfDaySession: HalfDaySession;
  totalHundredths: number;
  countedDates: Array<{
    date: string;
    halfDaySession: HalfDaySession;
    hundredths: number;
    shiftName?: string | null;
    crossesMidnight?: boolean;
  }>;
  skippedDates: Array<{
    date: string;
    reason: "WEEKLY_OFF" | "HOLIDAY";
    label: string;
  }>;
  reason: string;
  status: LeaveRequestStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  cancelReason: string | null;
  balanceAvailableHundredths: number | null;
  coverage: Array<{
    date: string;
    requestedWindowLabel?: string;
    scheduledNames: string[];
    availableWorkingNames?: string[];
    offNames: string[];
    onLeaveNames: string[];
    minimumRequired?: number;
    hasPublishedShifts?: boolean;
    isShortStaffed?: boolean;
    warningMessage?: string | null;
  }>;
}

interface PreviewResponse {
  preview: {
    valid: boolean;
    errors: string[];
    countedDates: Array<{
      date: string;
      halfDaySession: HalfDaySession;
      hundredths: number;
      shiftName?: string | null;
      crossesMidnight?: boolean;
    }>;
    skippedDates: Array<{
      date: string;
      reason: "WEEKLY_OFF" | "HOLIDAY";
      label: string;
    }>;
    totalHundredths: number;
    projectedRemainingHundredths: number;
  };
  balance: {
    availableHundredths: number;
    pendingHundredths: number;
  };
}

const STATUS_BADGE: Record<
  LeaveRequestStatus,
  { label: string; className: string; dot: string }
> = {
  PENDING: {
    label: "Awaiting approval",
    className: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]",
    dot: "bg-[var(--color-warn-dot)]",
  },
  APPROVED: {
    label: "Approved",
    className: "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]",
    dot: "bg-[var(--color-ok-dot)]",
  },
  REJECTED: {
    label: "Declined",
    className: "bg-[var(--err-bg)] text-[var(--err-text)] border-[var(--color-err-border)]",
    dot: "bg-[var(--color-err-dot)]",
  },
  WITHDRAWN: {
    label: "Withdrawn",
    className: "bg-[var(--surface-subtle)] text-[var(--text-secondary)] border-[var(--border)]",
    dot: "bg-[var(--text-muted)]",
  },
  CANCEL_REQUESTED: {
    label: "Cancellation pending",
    className: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]",
    dot: "bg-[var(--color-warn-dot)]",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "bg-[var(--surface-subtle)] text-[var(--text-secondary)] border-[var(--border)]",
    dot: "bg-[var(--text-muted)]",
  },
};

const LEDGER_LABELS: Record<LeaveLedgerEntryType, string> = {
  OPENING: "Opening balance",
  GRANT: "Grant",
  ACCRUAL: "Monthly accrual",
  ADJUSTMENT: "Manual adjustment",
  LEAVE_APPROVED: "Leave used",
  REVERSAL: "Cancelled leave restored",
  CARRYOVER: "Carryover",
};

export function LeaveClient(props: {
  employeeLinked: boolean;
  leaveEnabled: boolean;
  canReview: boolean;
  canConfig: boolean;
  todayIso: string;
  leaveTypes: LeaveTypeItem[];
  myBalances: BalanceRow[];
  myLedger: LedgerRow[];
  myRequests: LeaveRequestRow[];
  teamRequests: LeaveRequestRow[];
  employees: Array<{ id: string; fullName: string; employeeCode: string }>;
}) {
  const router = useRouter();
  const { version: inboxVersion, refreshSummary } = useInboxContext();

  useEffect(() => {
    if (inboxVersion === 0) return;
    router.refresh();
  }, [inboxVersion, router]);

  const initialTab =
    !props.employeeLinked && props.canReview
      ? "approvals"
      : "my";
  const [tab, setTab] = useState<"my" | "approvals" | "admin">(initialTab);

  // Request form state
  const activeTypes = props.leaveTypes.filter((t) => t.isActive);
  const [leaveTypeId, setLeaveTypeId] = useState(activeTypes[0]?.id ?? "");
  const [startDate, setStartDate] = useState(props.todayIso);
  const [endDate, setEndDate] = useState(props.todayIso);
  const [halfDaySession, setHalfDaySession] =
    useState<HalfDaySession>("FULL_DAY");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Decision / action state
  const [selectedApprovalId, setSelectedApprovalId] = useState<string>(
    () =>
      props.teamRequests.find(
        (r) => r.status === "PENDING" || r.status === "CANCEL_REQUESTED",
      )?.id ??
      props.teamRequests[0]?.id ??
      "",
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [cancelNotes, setCancelNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin: new leave type form
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newIsPaid, setNewIsPaid] = useState(true);
  const [newAllowHalfDay, setNewAllowHalfDay] = useState(true);
  const [newAnnualDays, setNewAnnualDays] = useState("12");
  const [newMonthlyDays, setNewMonthlyDays] = useState("1");
  const [newCarryoverDays, setNewCarryoverDays] = useState("5");

  // Admin: grant form
  const [grantEmpId, setGrantEmpId] = useState(props.employees[0]?.id ?? "");
  const [grantTypeId, setGrantTypeId] = useState(activeTypes[0]?.id ?? "");
  const [grantEntryType, setGrantEntryType] = useState<
    "OPENING" | "GRANT" | "ADJUSTMENT" | "CARRYOVER"
  >("GRANT");
  const [grantDays, setGrantDays] = useState("1");
  const [grantNote, setGrantNote] = useState("");

  // Admin: accrual runner
  const [accrualMonth, setAccrualMonth] = useState(props.todayIso.slice(0, 7));

  const selectedType = activeTypes.find((t) => t.id === leaveTypeId);
  const pendingTeamCount = props.teamRequests.filter(
    (r) => r.status === "PENDING" || r.status === "CANCEL_REQUESTED",
  ).length;
  const activeApproval =
    props.teamRequests.find((r) => r.id === selectedApprovalId) ??
    props.teamRequests.find(
      (r) => r.status === "PENDING" || r.status === "CANCEL_REQUESTED",
    ) ??
    props.teamRequests[0] ??
    null;

  useEffect(() => {
    if (!props.employeeLinked || !leaveTypeId || !startDate || !endDate) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    fetch("/api/v1/leave/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        leaveTypeId,
        startDate,
        endDate: halfDaySession === "FULL_DAY" ? endDate : startDate,
        halfDaySession,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as PreviewResponse;
      })
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.employeeLinked, leaveTypeId, startDate, endDate, halfDaySession]);

  async function handleSubmitRequest(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/leave/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leaveTypeId,
          startDate,
          endDate: halfDaySession === "FULL_DAY" ? endDate : startDate,
          halfDaySession,
          reason,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not submit leave request.");
        return;
      }
      setNotice("Leave request submitted and sent to your manager.");
      setReason("");
      void refreshSummary();
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleWithdraw(id: string) {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/leave/requests/${id}/withdraw`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not withdraw request.");
        return;
      }
      setNotice("Request withdrawn.");
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancel(id: string) {
    const cancelReason = (cancelNotes[id] ?? "").trim();
    if (cancelReason.length < 2) {
      setError("Add a short reason to cancel this leave.");
      return;
    }
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/leave/requests/${id}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        request?: { status?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not cancel leave.");
        return;
      }
      setNotice(
        body.request?.status === "CANCELLED"
          ? "Leave cancelled and balance restored."
          : "Cancellation request sent to your manager.",
      );
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleReview(
    id: string,
    decision: "APPROVE" | "REJECT" | "APPROVE_CANCEL" | "REJECT_CANCEL",
  ) {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const note = (notes[id] ?? "").trim() || undefined;
      const res = await fetch(`/api/v1/leave/requests/${id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note }),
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
          ? "Leave approved and balance updated."
          : decision === "APPROVE_CANCEL"
            ? "Leave cancelled and balance restored once."
            : decision === "REJECT"
              ? "Leave request declined."
              : "Cancellation declined; leave stays approved.",
      );
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateType(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/leave/types", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: newCode,
          name: newName,
          isPaid: newIsPaid,
          allowHalfDay: newAllowHalfDay,
          annualGrantDays: Number(newAnnualDays) || 0,
          monthlyAccrualDays: Number(newMonthlyDays) || 0,
          maxCarryoverDays: Number(newCarryoverDays) || 0,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not create leave type.");
        return;
      }
      setNotice(`Created leave type "${newName}".`);
      setNewCode("");
      setNewName("");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGrant(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/leave/balances", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId: grantEmpId,
          leaveTypeId: grantTypeId,
          entryType: grantEntryType,
          days: Number(grantDays),
          note: grantNote,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not update leave balance.");
        return;
      }
      setNotice("Leave balance entry recorded in the ledger.");
      setGrantNote("");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRunAccrual() {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/leave/balances", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "run_accrual",
          periodMonth: accrualMonth,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        createdCount?: number;
        skippedCount?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not run monthly accrual.");
        return;
      }
      setNotice(
        `Monthly accrual for ${accrualMonth}: ${body.createdCount ?? 0} added, ${body.skippedCount ?? 0} already posted.`,
      );
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Leave & Time Off
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Check balances, request full-day or half-day leave, and review team coverage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={tab === "approvals" ? "/help#managers" : "/help#employees"}
            className="inline-flex min-h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] sm:hidden"
          >
            How to use
          </a>
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setTab("my")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              tab === "my"
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            My leave
          </button>
          {props.canReview && (
            <button
              type="button"
              onClick={() => setTab("approvals")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                tab === "approvals"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              Approvals
              {pendingTeamCount > 0 ? ` (${pendingTeamCount})` : ""}
            </button>
          )}
          {props.canConfig && (
            <button
              type="button"
              onClick={() => setTab("admin")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                tab === "admin"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              Setup & accruals
            </button>
          )}
          </div>
        </div>
      </div>

      {!props.leaveEnabled && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The Leave module is currently turned off for this business. You can still view historical records, but new requests and changes are paused.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          {notice}
        </div>
      )}

      {tab === "my" && (
        <div className="space-y-6">
          {!props.employeeLinked ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
              Your login isn&apos;t linked to a staff profile yet, so you don&apos;t have personal leave balances. Use the <strong>Approvals</strong> or <strong>Setup & accruals</strong> tabs to manage team leave.
            </div>
          ) : (
            <>
              {/* Balances summary */}
              <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {props.myBalances.map((b) => (
                  <div
                    key={b.leaveTypeId}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {b.leaveTypeName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {b.isPaid ? "Paid leave" : "Unpaid leave"} · {b.leaveTypeCode}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          b.isPaid
                            ? "border-[#C7D2FE] bg-[var(--accent-soft)] text-[#312E81]"
                            : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        {b.isPaid ? "Paid" : "Unpaid"}
                      </span>
                    </div>

                    <p className="mt-3 text-2xl font-bold text-slate-900">
                      {b.isPaid ? formatLeaveDays(b.availableHundredths) : "As needed"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {b.isPaid ? "Available to request" : "Tracked for payroll"}
                    </p>

                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
                      <div>
                        <span className="block text-slate-400">Pending</span>
                        <span className="font-medium text-amber-700">
                          {formatLeaveDays(b.pendingHundredths)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-400">Used</span>
                        <span className="font-medium text-slate-800">
                          {formatLeaveDays(b.usedHundredths)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </section>

              {/* Request leave form */}
              <section
                id="request-leave"
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <h2 className="text-lg font-semibold text-slate-900">
                  Request leave
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Weekly days off and branch holidays are skipped automatically.
                </p>

                <form
                  onSubmit={(e) => void handleSubmitRequest(e)}
                  className="mt-4 grid gap-4 sm:grid-cols-2"
                >
                  <div>
                    <label
                      htmlFor="leave-type"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Leave type
                    </label>
                    <select
                      id="leave-type"
                      value={leaveTypeId}
                      onChange={(e) => {
                        setLeaveTypeId(e.target.value);
                        const next = activeTypes.find((t) => t.id === e.target.value);
                        if (next && !next.allowHalfDay) setHalfDaySession("FULL_DAY");
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {activeTypes.map((lt) => (
                        <option key={lt.id} value={lt.id}>
                          {lt.name} ({lt.isPaid ? "Paid" : "Unpaid"})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="half-day-session"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Duration
                    </label>
                    <select
                      id="half-day-session"
                      value={halfDaySession}
                      onChange={(e) => {
                        const val = e.target.value as HalfDaySession;
                        setHalfDaySession(val);
                        if (val !== "FULL_DAY") setEndDate(startDate);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="FULL_DAY">Full day(s)</option>
                      {selectedType?.allowHalfDay !== false && (
                        <>
                          <option value="FIRST_HALF">
                            Morning off (first half — 0.5 day)
                          </option>
                          <option value="SECOND_HALF">
                            Afternoon off (second half — 0.5 day)
                          </option>
                        </>
                      )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="leave-start"
                      className="block text-xs font-medium text-slate-700"
                    >
                      {halfDaySession === "FULL_DAY" ? "Start date" : "Date"}
                    </label>
                    <input
                      id="leave-start"
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        if (halfDaySession !== "FULL_DAY" || endDate < e.target.value) {
                          setEndDate(e.target.value);
                        }
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>

                  {halfDaySession === "FULL_DAY" && (
                    <div>
                      <label
                        htmlFor="leave-end"
                        className="block text-xs font-medium text-slate-700"
                      >
                        End date
                      </label>
                      <input
                        id="leave-end"
                        type="date"
                        required
                        min={startDate}
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="leave-reason"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Reason for your manager
                    </label>
                    <input
                      id="leave-reason"
                      type="text"
                      required
                      minLength={2}
                      placeholder="e.g., Family appointment, dentist visit"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>

                  {/* Pre-submit preview */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:col-span-2">
                    {previewLoading ? (
                      <p className="text-slate-500">Checking schedule and balance…</p>
                    ) : preview ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">
                            Will use: {formatLeaveDays(preview.preview.totalHundredths)}
                          </span>
                          {selectedType?.isPaid && (
                            <span className="text-xs text-slate-600">
                              Remaining after approval:{" "}
                              <strong>
                                {formatLeaveDays(preview.preview.projectedRemainingHundredths)}
                              </strong>
                            </span>
                          )}
                        </div>

                        {preview.preview.countedDates.length > 0 && (
                          <p className="text-xs text-slate-600">
                            Counted work dates:{" "}
                            {preview.preview.countedDates
                              .map((d) =>
                                d.shiftName
                                  ? `${d.date} (${d.shiftName} shift)`
                                  : d.date,
                              )
                              .join(", ")}
                          </p>
                        )}

                        {preview.preview.skippedDates.length > 0 && (
                          <p className="text-xs text-[#312E81]">
                            Skipped automatically:{" "}
                            {preview.preview.skippedDates
                              .map((s) => `${s.date} — ${s.label}`)
                              .join(" · ")}
                          </p>
                        )}

                        {preview.preview.errors.length > 0 && (
                          <ul className="list-disc pl-4 text-xs text-red-700">
                            {preview.preview.errors.map((err) => (
                              <li key={err}>{err}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Pick dates to preview how much leave will be used.
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        !props.leaveEnabled ||
                        (preview !== null && !preview.preview.valid)
                      }
                      className="w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50 sm:w-auto"
                    >
                      {submitting ? "Submitting…" : "Submit leave request"}
                    </button>
                  </div>
                </form>
              </section>

              {/* My requests */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-lg font-semibold text-slate-900">
                  My requests
                </h2>
                {props.myRequests.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    No leave requests yet.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {props.myRequests.map((r) => {
                      const badge = STATUS_BADGE[r.status];
                      return (
                        <div
                          key={r.id}
                          className="rounded-lg border border-slate-200 p-3.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {r.leaveTypeName} · {formatLeaveDays(r.totalHundredths)}
                              </p>
                              <p className="text-xs text-slate-600">
                                {r.startDate === r.endDate
                                  ? r.startDate
                                  : `${r.startDate} to ${r.endDate}`}{" "}
                                · {formatHalfDayLabel(r.halfDaySession)} ·{" "}
                                {r.isPaid ? "Paid" : "Unpaid"}
                              </p>
                            </div>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs text-slate-700">
                            Reason: {r.reason}
                          </p>
                          {r.decisionNote && (
                            <p className="mt-1 text-xs text-slate-500">
                              Manager note: {r.decisionNote}
                              {r.reviewedByName ? ` (${r.reviewedByName})` : ""}
                            </p>
                          )}

                          {r.status === "PENDING" && props.leaveEnabled && (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void handleWithdraw(r.id)}
                              className="mt-2.5 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Withdraw request
                            </button>
                          )}

                          {r.status === "APPROVED" && props.leaveEnabled && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                placeholder="Reason to cancel"
                                value={cancelNotes[r.id] ?? ""}
                                onChange={(e) =>
                                  setCancelNotes((p) => ({
                                    ...p,
                                    [r.id]: e.target.value,
                                  }))
                                }
                                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs"
                              />
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => void handleCancel(r.id)}
                                className="rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                {props.canReview
                                  ? "Cancel & restore balance"
                                  : "Request cancellation"}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Auditable balance ledger */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-lg font-semibold text-slate-900">
                  Balance history
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Every grant, accrual, approved leave, and cancelled reversal is recorded permanently.
                </p>
                {props.myLedger.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    No balance transactions yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 pr-3 font-medium">Change</th>
                          <th className="py-2 pr-3 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {props.myLedger.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-2 pr-3 whitespace-nowrap text-slate-600">
                              {entry.effectiveDate}
                            </td>
                            <td className="py-2 pr-3 font-medium text-slate-800">
                              {entry.leaveTypeName} · {LEDGER_LABELS[entry.entryType]}
                            </td>
                            <td
                              className={`py-2 pr-3 whitespace-nowrap font-semibold ${
                                entry.deltaHundredths >= 0
                                  ? "text-emerald-700"
                                  : "text-red-700"
                              }`}
                            >
                              {entry.deltaHundredths >= 0 ? "+" : ""}
                              {formatLeaveDays(entry.deltaHundredths)}
                            </td>
                            <td className="py-2 text-slate-600">{entry.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {tab === "approvals" && props.canReview && (
        <section>
          {props.teamRequests.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
              No team leave requests found in your assigned scope.
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
              {/* Left pane: selectable request queue */}
              <div
                aria-label="Leave approval queue"
                className="space-y-2.5 lg:col-span-5"
              >
                <div className="flex items-center justify-between px-1 text-xs text-slate-500">
                  <span className="font-semibold uppercase tracking-wide text-slate-600">
                    Team requests ({props.teamRequests.length})
                  </span>
                  {pendingTeamCount > 0 && (
                    <span className="font-medium text-warn-text">
                      {pendingTeamCount} waiting for decision
                    </span>
                  )}
                </div>

                {props.teamRequests.map((r) => {
                  const badge = STATUS_BADGE[r.status];
                  const isSelected = activeApproval?.id === r.id;
                  const hasShortStaffed = r.coverage.some((c) => c.isShortStaffed);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-testid={`leave-queue-item-${r.id}`}
                      onClick={() => setSelectedApprovalId(r.id)}
                      aria-pressed={isSelected}
                      className={`w-full rounded-[var(--radius-panel)] border p-4 text-left transition-colors ${
                        isSelected
                          ? "border-[var(--accent)] bg-[var(--surface)] border-l-[3px] border-l-[var(--accent)]"
                          : "border-[var(--border)] bg-[var(--surface-low)] hover:border-[var(--border-strong)] hover:bg-[var(--surface)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {r.employeeName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {r.workplaceName} · {r.leaveTypeName}
                          </p>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                          {badge.label}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                        <span className="tabular-nums">
                          {r.startDate === r.endDate
                            ? r.startDate
                            : `${r.startDate} to ${r.endDate}`}{" "}
                          · {formatLeaveDays(r.totalHundredths)} · {formatHalfDayLabel(r.halfDaySession)}
                        </span>
                        {hasShortStaffed && (
                          <span className="rounded bg-warn-bg px-1.5 py-0.5 text-[11px] font-semibold text-warn-text">
                            Short-staffed
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right pane: sticky selected request detail & branch coverage */}
              {activeApproval && (() => {
                const r = activeApproval;
                const badge = STATUS_BADGE[r.status];
                return (
                  <article
                    key={r.id}
                    data-testid={`leave-review-card-${r.id}`}
                    className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-5 lg:sticky lg:top-20 lg:col-span-7"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Selected request
                        </p>
                        <h3 className="mt-0.5 text-lg font-semibold text-slate-900">
                          {r.employeeName}{" "}
                          <span className="text-xs font-normal text-slate-500">
                            ({r.employeeCode} · {r.workplaceName})
                          </span>
                        </h3>
                        <p className="mt-1 text-sm text-slate-700">
                          <strong>{r.leaveTypeName}</strong> ({r.isPaid ? "Paid" : "Unpaid"}) ·{" "}
                          {formatLeaveDays(r.totalHundredths)} ·{" "}
                          <span className="tabular-nums">
                            {r.startDate === r.endDate
                              ? r.startDate
                              : `${r.startDate} to ${r.endDate}`}
                          </span>{" "}
                          · {formatHalfDayLabel(r.halfDaySession)}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                        <p className="font-semibold text-slate-700">Employee&apos;s note</p>
                        <p className="mt-1 text-slate-800">{r.reason || "No reason added."}</p>
                        {r.cancelReason ? (
                          <p className="mt-1.5 font-medium text-warn-text">
                            Cancel reason: {r.cancelReason}
                          </p>
                        ) : null}
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                        <p className="font-semibold text-slate-700">Remaining balance</p>
                        <p className="mt-1 text-base font-bold text-slate-900">
                          {r.isPaid && r.balanceAvailableHundredths !== null
                            ? formatLeaveDays(r.balanceAvailableHundredths)
                            : r.isPaid
                              ? "—"
                              : "Unpaid leave"}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {r.isPaid
                            ? r.status === "APPROVED"
                              ? `Used ${formatLeaveDays(r.totalHundredths)} from balance`
                              : `Uses ${formatLeaveDays(r.totalHundredths)} if approved`
                            : "Tracked separately for payroll"}
                        </p>
                      </div>
                    </div>

                    {/* Branch coverage snapshot with real-data short-staffed warning */}
                    {r.coverage.length > 0 && (
                      <div className="mt-4 rounded-lg border border-outline-soft bg-surface-low p-4 text-xs space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-slate-900">
                            Branch coverage ({r.workplaceName})
                          </p>
                          {r.coverage.some((c) => c.isShortStaffed) && (
                            <span
                              role="alert"
                              className="inline-flex items-center gap-1.5 rounded-md border border-warn-dot/30 bg-warn-bg px-2.5 py-0.5 font-semibold text-warn-text"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-warn-dot" aria-hidden="true" />
                              Short-staffed warning
                            </span>
                          )}
                        </div>
                        <div className="space-y-2 text-slate-700">
                          {r.coverage.map((c) => (
                            <div
                              key={c.date}
                              className={`rounded-md border p-3 ${
                                c.isShortStaffed
                                  ? "border-warn-dot/30 bg-warn-bg/60"
                                  : "border-outline-soft bg-white"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 tabular-nums">
                                  {c.date}
                                  {c.requestedWindowLabel ? (
                                    <span className="ml-1.5 font-normal text-slate-600">
                                      · {c.requestedWindowLabel}
                                    </span>
                                  ) : null}
                                </span>
                                {c.hasPublishedShifts && (
                                  <span
                                    data-testid={`coverage-pill-${c.date}`}
                                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                      c.isShortStaffed
                                        ? "border-warn-dot/30 bg-warn-bg text-warn-text"
                                        : "border-ok-dot/25 bg-ok-bg text-ok-text"
                                    }`}
                                  >
                                    {(c.availableWorkingNames ?? c.scheduledNames).length} working
                                    {c.minimumRequired ? ` / ${c.minimumRequired} min` : ""}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1.5">
                                Working:{" "}
                                {(c.availableWorkingNames ?? c.scheduledNames).length > 0
                                  ? (c.availableWorkingNames ?? c.scheduledNames).join(", ")
                                  : "None scheduled"}
                                {c.offNames.length > 0 ? ` · Off: ${c.offNames.join(", ")}` : ""}
                                {c.onLeaveNames.length > 0 ? (
                                  <span className="font-medium text-warn-text">
                                    {" "}
                                    · On leave: {c.onLeaveNames.join(", ")}
                                  </span>
                                ) : null}
                              </p>
                              {c.isShortStaffed && c.warningMessage && (
                                <p className="mt-1.5 font-semibold text-warn-text">
                                  {c.warningMessage}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(r.status === "PENDING" ||
                      r.status === "CANCEL_REQUESTED" ||
                      r.status === "APPROVED") &&
                      props.leaveEnabled && (
                        <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                          <div>
                            <label
                              htmlFor={`decision-note-${r.id}`}
                              className="block text-xs font-semibold text-slate-700"
                            >
                              Decision note
                            </label>
                            <input
                              id={`decision-note-${r.id}`}
                              type="text"
                              placeholder="Optional to approve, helpful when declining or cancelling"
                              value={notes[r.id] ?? ""}
                              onChange={(e) =>
                                setNotes((p) => ({ ...p, [r.id]: e.target.value }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                            />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {r.status === "PENDING" && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() => void handleReview(r.id, "APPROVE")}
                                  className="min-h-[42px] rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() => void handleReview(r.id, "REJECT")}
                                  className="min-h-[42px] rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                  Decline
                                </button>
                              </>
                            )}
                            {r.status === "CANCEL_REQUESTED" && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() =>
                                    void handleReview(r.id, "APPROVE_CANCEL")
                                  }
                                  className="min-h-[42px] rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                                >
                                  Approve cancellation
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() =>
                                    void handleReview(r.id, "REJECT_CANCEL")
                                  }
                                  className="min-h-[42px] rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Keep approved
                                </button>
                              </>
                            )}
                            {r.status === "APPROVED" && (
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() =>
                                  void handleReview(r.id, "APPROVE_CANCEL")
                                }
                                className="min-h-[42px] rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                              >
                                Cancel & restore balance
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                    {r.reviewedByName && (
                      <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
                        Last updated by <strong>{r.reviewedByName}</strong>
                        {r.decisionNote ? ` — "${r.decisionNote}"` : ""}
                      </p>
                    )}
                  </article>
                );
              })()}
            </div>
          )}
        </section>
      )}

      {tab === "admin" && props.canConfig && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Leave types */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-900">Leave types</h2>
            <div className="mt-3 space-y-2">
              {props.leaveTypes.map((lt) => (
                <div
                  key={lt.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {lt.name} ({lt.code})
                    </p>
                    <p className="text-slate-500">
                      {lt.isPaid ? "Paid" : "Unpaid"} ·{" "}
                      {lt.allowHalfDay ? "Half-day allowed" : "Full-day only"} ·{" "}
                      {formatLeaveDays(lt.monthlyAccrualHundredths)}/mo · Carryover{" "}
                      {formatLeaveDays(lt.maxCarryoverHundredths)}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      lt.isActive
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {lt.isActive ? "Active" : "Paused"}
                  </span>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => void handleCreateType(e)}
              className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2"
            >
              <p className="text-xs font-semibold text-slate-700 sm:col-span-2">
                Add leave type
              </p>
              <input
                type="text"
                required
                placeholder="Code (e.g. SL)"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Name (e.g. Sick Leave)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                step="0.5"
                min="0"
                placeholder="Annual grant days"
                value={newAnnualDays}
                onChange={(e) => setNewAnnualDays(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                step="0.5"
                min="0"
                placeholder="Monthly accrual days"
                value={newMonthlyDays}
                onChange={(e) => setNewMonthlyDays(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                step="0.5"
                min="0"
                placeholder="Max carryover days"
                value={newCarryoverDays}
                onChange={(e) => setNewCarryoverDays(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              />
              <div className="flex items-center gap-4 text-xs text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={newIsPaid}
                    onChange={(e) => setNewIsPaid(e.target.checked)}
                  />
                  Paid
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={newAllowHalfDay}
                    onChange={(e) => setNewAllowHalfDay(e.target.checked)}
                  />
                  Half-day
                </label>
              </div>
              <button
                type="submit"
                disabled={submitting || !props.leaveEnabled}
                className="rounded-md bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:col-span-2"
              >
                Create leave type
              </button>
            </form>
          </section>

          {/* Grants & accruals */}
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">
                Grant or adjust balance
              </h2>
              <form
                onSubmit={(e) => void handleGrant(e)}
                className="mt-3 grid gap-3 sm:grid-cols-2"
              >
                <select
                  value={grantEmpId}
                  onChange={(e) => setGrantEmpId(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  {props.employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
                <select
                  value={grantTypeId}
                  onChange={(e) => setGrantTypeId(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  {activeTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.name}
                    </option>
                  ))}
                </select>
                <select
                  value={grantEntryType}
                  onChange={(e) =>
                    setGrantEntryType(
                      e.target.value as
                        | "OPENING"
                        | "GRANT"
                        | "ADJUSTMENT"
                        | "CARRYOVER",
                    )
                  }
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  <option value="GRANT">Grant</option>
                  <option value="OPENING">Opening balance</option>
                  <option value="ADJUSTMENT">Adjustment (+/-)</option>
                  <option value="CARRYOVER">Carryover</option>
                </select>
                <input
                  type="number"
                  step="0.5"
                  required
                  placeholder="Days (e.g. 2 or -0.5)"
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  minLength={2}
                  placeholder="Reason / note for audit trail"
                  value={grantNote}
                  onChange={(e) => setGrantNote(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs sm:col-span-2"
                />
                <button
                  type="submit"
                  disabled={submitting || !props.leaveEnabled}
                  className="rounded-md bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:col-span-2"
                >
                  Post balance entry
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">
                Monthly accrual job
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Safe to run multiple times — staff who already received this month&apos;s accrual are skipped automatically.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  type="month"
                  value={accrualMonth}
                  onChange={(e) => setAccrualMonth(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={submitting || !props.leaveEnabled}
                  onClick={() => void handleRunAccrual()}
                  className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Run accrual
                </button>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
