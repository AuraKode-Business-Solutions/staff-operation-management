"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { StatusTag } from "@/components/editorial-ui";
import { formatMinorUnits } from "@/modules/shared/money";

export interface PayrollRunSummaryRow {
  id: string;
  workplaceId: string | null;
  scopeLabel: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  currency: string;
  roundingRule: string;
  status: string;
  activeRevisionNumber: number;
  employeeCount: number;
  blockerCount: number;
  warningCount: number;
  totals: {
    earnedMinor: string;
    adjustmentsNetMinor: string;
    netPayableMinor: string;
    paymentsMinor: string;
    advanceOutstandingMinor: string;
    remainingDuesMinor: string;
  };
  reviewedAt: string | null;
  reviewedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  reopenReason: string | null;
}

interface DiscrepancyItem {
  code: string;
  severity: "BLOCKER" | "WARNING";
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workDate: string | null;
  message: string;
  nextAction: string;
  href: string;
}

interface RunDetailPayload {
  run: PayrollRunSummaryRow;
  isStaleSinceReview: boolean;
  hasPostCloseInputDrift: boolean;
  liveDraftSnapshot: {
    employeeCount: number;
    blockerCount: number;
    warningCount: number;
    totals: PayrollRunSummaryRow["totals"];
    discrepancies: DiscrepancyItem[];
    employees: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      workplaceName: string;
      rateSummary: string;
      regularMinutesTotal: number;
      approvedOvertimeMinutesTotal: number;
      paidLeaveHundredths: number;
      unpaidLeaveHundredths: number;
      earnedMinor: string;
      adjustmentsNetMinor: string;
      netPayableMinor: string;
      paymentsMinor: string;
      remainingDuesMinor: string;
      advanceOutstandingMinor: string;
      lines: Array<{
        key: string;
        category: string;
        label: string;
        amountMinor: string;
        currency: string;
        formula: string;
        explanation: string;
      }>;
    }>;
  };
  revisions: Array<{
    id: string;
    revisionNumber: number;
    isCurrent: boolean;
    closedAt: string;
    closedByName: string | null;
    approvedByName: string | null;
    totalNetPayableMinor: string;
    reopenReason: string | null;
    summarySnapshot: {
      previousRevisionNumber?: number | null;
      netPayableDeltaMinor?: string | null;
    };
  }>;
  selectedRevisionNumber: number | null;
  statements: Array<{
    id: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    workplaceName: string;
    rateSummary: string;
    currency: string;
    earnedMinor: string;
    adjustmentsNetMinor: string;
    netPayableMinor: string;
    paymentsRecordedMinor: string;
    remainingBalanceMinor: string;
    advanceOutstandingMinor: string;
    hasOverpaymentWarning: boolean;
    hasDuplicateRefWarning: boolean;
    lines: Array<{
      key: string;
      category: string;
      label: string;
      amountMinor: string;
      currency: string;
      formula: string;
      explanation: string;
    }>;
  }>;
  reconciliation: {
    netPayableMinor: string;
    paymentsRecordedMinor: string;
    remainingBalanceMinor: string;
    duplicateReferences: string[];
    overpaymentCount: number;
  } | null;
  payments: Array<{
    id: string;
    employeeName: string;
    amountMinor: string;
    currency: string;
    effectiveDate: string;
    reference: string | null;
    description: string;
    actorName: string | null;
    isDuplicateReference: boolean;
  }>;
  corrections: Array<{
    id: string;
    correctionMode: string;
    status: string;
    employeeName: string;
    entryType: string | null;
    amountMinor: string | null;
    currency: string | null;
    targetPeriodStart: string | null;
    targetPeriodEnd: string | null;
    reason: string;
    actorName: string | null;
    createdAt: string;
  }>;
}

function fmt(minorStr: string, currency: string): string {
  return formatMinorUnits({ amountMinor: BigInt(minorStr), currency });
}

function majorToMinorString(raw: string): string | null {
  const cleaned = raw.trim().replaceAll(",", "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.split(".");
  return `${whole}${frac.padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");
}

function makeKey(prefix: string): string {
  return `${prefix}:${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now()}`;
}

const STATUS_META: Record<string, { label: string; tone: "neutral" | "warn" | "teal" | "ok" | "err" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  IN_REVIEW: { label: "In review", tone: "teal" },
  APPROVED: { label: "Approved", tone: "ok" },
  CLOSED: { label: "Closed & locked", tone: "ok" },
  REOPENED: { label: "Reopened", tone: "warn" },
  SUPERSEDED: { label: "Superseded", tone: "neutral" },
};

export function PayrollRunsPanel(props: {
  initialRuns: PayrollRunSummaryRow[];
  workplaces: Array<{ id: string; name: string }>;
  payrollEnabled: boolean;
  canReview: boolean;
  canApprove: boolean;
  canClose: boolean;
  canExport: boolean;
  canRecordPayment: boolean;
  canWriteLedger: boolean;
  defaultPeriodStart: string;
  defaultPeriodEnd: string;
  onNotice: (msg: string) => void;
  onError: (msg: string | null) => void;
}) {
  const [runs, setRuns] = useState<PayrollRunSummaryRow[]>(props.initialRuns);
  const [selectedRunId, setSelectedRunId] = useState<string>(
    props.initialRuns[0]?.id ?? "",
  );
  const [selectedRev, setSelectedRev] = useState<number | undefined>(undefined);
  const [detail, setDetail] = useState<RunDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expandedEmpId, setExpandedEmpId] = useState<string>("");

  // Create draft form
  const [newStart, setNewStart] = useState(props.defaultPeriodStart);
  const [newEnd, setNewEnd] = useState(props.defaultPeriodEnd);
  const [newWpId, setNewWpId] = useState<string>("");
  const [newLabel, setNewLabel] = useState("");

  // Notes / dialogs
  const [closeNotes, setCloseNotes] = useState("");
  const [reopenReason, setReopenReason] = useState("");

  // Payment form
  const [payEmpId, setPayEmpId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(props.defaultPeriodEnd);
  const [payRef, setPayRef] = useState("");
  const [payDesc, setPayDesc] = useState("");
  const [payKey, setPayKey] = useState(() => makeKey("pay"));

  // Later-period correction form
  const [corrEmpId, setCorrEmpId] = useState("");
  const [corrType, setCorrType] = useState<"ALLOWANCE" | "INCENTIVE" | "DEDUCTION" | "REIMBURSEMENT">("ALLOWANCE");
  const [corrAmount, setCorrAmount] = useState("");
  const [corrStart, setCorrStart] = useState("2027-02-01");
  const [corrEnd, setCorrEnd] = useState("2027-02-28");
  const [corrReason, setCorrReason] = useState("");

  async function refreshRunsList() {
    const res = await fetch("/api/v1/payroll/runs");
    if (res.ok) {
      const json = (await res.json()) as { runs: PayrollRunSummaryRow[] };
      setRuns(json.runs);
    }
  }

  async function loadDetail(runId: string, rev?: number) {
    if (!runId) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const q = rev ? `?revision=${rev}` : "";
      const res = await fetch(`/api/v1/payroll/runs/${runId}${q}`);
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        props.onError(j.error?.message ?? "Could not load payroll run.");
        return;
      }
      const json = (await res.json()) as RunDetailPayload;
      setDetail(json);
      if (json.statements.length > 0) {
        setPayEmpId((cur) =>
          json.statements.some((s) => s.employeeId === cur)
            ? cur
            : json.statements[0]!.employeeId,
        );
        setCorrEmpId((cur) =>
          json.statements.some((s) => s.employeeId === cur)
            ? cur
            : json.statements[0]!.employeeId,
        );
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  useEffect(() => {
    void loadDetail(selectedRunId, selectedRev);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRunId, selectedRev]);

  async function handleCreateRun(e: FormEvent) {
    e.preventDefault();
    props.onError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/payroll/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          periodStart: newStart,
          periodEnd: newEnd,
          workplaceId: newWpId || null,
          label: newLabel.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        run?: PayrollRunSummaryRow;
        error?: { message?: string };
      };
      if (!res.ok || !json.run) {
        props.onError(json.error?.message ?? "Could not create draft run.");
        return;
      }
      setNewLabel("");
      await refreshRunsList();
      setSelectedRunId(json.run.id);
      setSelectedRev(undefined);
      props.onNotice(`Draft payroll run created for ${json.run.periodStart} to ${json.run.periodEnd}.`);
    } finally {
      setBusy(false);
    }
  }

  async function runAction(
    path: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    if (!selectedRunId) return;
    props.onError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/payroll/runs/${selectedRunId}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        alreadyClosed?: boolean;
        warnings?: string[];
        error?: { message?: string };
      };
      if (!res.ok) {
        props.onError(json.error?.message ?? `Could not complete ${path}.`);
        await loadDetail(selectedRunId, selectedRev);
        await refreshRunsList();
        return;
      }
      await refreshRunsList();
      setSelectedRev(undefined);
      await loadDetail(selectedRunId, undefined);
      const warnSuffix =
        json.warnings && json.warnings.length > 0
          ? ` Notice: ${json.warnings.join(" ")}`
          : "";
      props.onNotice(
        (json.alreadyClosed ? "Already closed — showing existing finalized revision." : successMsg) +
          warnSuffix,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    const amountMinor = majorToMinorString(payAmount);
    if (!amountMinor) {
      props.onError("Enter a valid positive payment amount.");
      return;
    }
    await runAction(
      "payments",
      {
        employeeId: payEmpId,
        amountMinor,
        effectiveDate: payDate,
        reference: payRef.trim(),
        description: payDesc.trim() || undefined,
        idempotencyKey: payKey,
      },
      "External payment recorded and balance updated.",
    );
    setPayAmount("");
    setPayRef("");
    setPayDesc("");
    setPayKey(makeKey("pay"));
  }

  async function handleLaterCorrection(e: FormEvent) {
    e.preventDefault();
    const amountMinor = majorToMinorString(corrAmount);
    if (!amountMinor) {
      props.onError("Enter a valid positive adjustment amount.");
      return;
    }
    await runAction(
      "corrections",
      {
        employeeId: corrEmpId,
        entryType: corrType,
        amountMinor,
        effectiveDate: corrStart,
        targetPeriodStart: corrStart,
        targetPeriodEnd: corrEnd,
        reason: corrReason.trim(),
        idempotencyKey: makeKey("corr"),
      },
      `Later-period adjustment queued for ${corrStart} to ${corrEnd}. Original finalized run stays unchanged.`,
    );
    setCorrAmount("");
    setCorrReason("");
  }

  const activeRun = detail?.run ?? null;
  const currency = activeRun?.currency ?? "INR";
  const isClosed = activeRun?.status === "CLOSED";
  const hasAnyRevision = (detail?.revisions.length ?? 0) > 0;
  const blockers =
    detail?.liveDraftSnapshot.discrepancies.filter((d) => d.severity === "BLOCKER") ?? [];
  const warnings =
    detail?.liveDraftSnapshot.discrepancies.filter((d) => d.severity === "WARNING") ?? [];

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
      {/* Left rail: Create Draft + Run List */}
      <div className="lg:col-span-4 space-y-4">
        {props.canReview && (
          <form onSubmit={(e) => void handleCreateRun(e)} className="keka-card p-4 space-y-3">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
              Set up pay period
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                  Start date
                </label>
                <input
                  type="date"
                  required
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                  End date
                </label>
                <input
                  type="date"
                  required
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                Scope
              </label>
              <select
                value={newWpId}
                onChange={(e) => setNewWpId(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All branches</option>
                {props.workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                Label (optional)
              </label>
              <input
                type="text"
                placeholder="e.g. January 2027 Payroll"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !props.payrollEnabled}
              className="h-[38px] w-full rounded-[8px] bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Generate draft
            </button>
          </form>
        )}

        <div className="space-y-2">
          <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Payroll runs ({runs.length})
          </p>
          {runs.length === 0 ? (
            <div className="keka-card p-6 text-center text-xs text-[var(--text-muted)]">
              No payroll runs created yet. Generate a draft above to begin.
            </div>
          ) : (
            runs.map((r) => {
              const active = r.id === selectedRunId;
              const meta = STATUS_META[r.status] ?? STATUS_META.DRAFT!;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRunId(r.id);
                    setSelectedRev(undefined);
                  }}
                  className={`w-full rounded-[12px] border p-3.5 text-left transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 shadow-sm"
                      : "border-[var(--border)] bg-white hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {r.label}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] tnum">
                        {r.periodStart} → {r.periodEnd} · {r.scopeLabel}
                      </p>
                    </div>
                    <StatusTag tone={meta.tone}>{meta.label}</StatusTag>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tnum">
                    <span className="text-[var(--text-secondary)]">
                      {r.employeeCount} staff
                      {r.activeRevisionNumber > 0 ? ` · Rev ${r.activeRevisionNumber}` : ""}
                      {r.blockerCount > 0 ? (
                        <span className="ml-1.5 font-semibold text-[var(--err-text)]">
                          · {r.blockerCount} blocker{r.blockerCount === 1 ? "" : "s"}
                        </span>
                      ) : null}
                    </span>
                    <span className="font-mono font-bold text-[var(--accent)]">
                      {fmt(r.totals.netPayableMinor, r.currency)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right workspace: Selected Run Detail */}
      <div className="lg:col-span-8 min-w-0 space-y-4">
        {loadingDetail && !detail ? (
          <div className="keka-card p-10 text-center text-sm text-[var(--text-muted)]">
            Loading payroll run…
          </div>
        ) : !detail || !activeRun ? (
          <div className="keka-card p-10 text-center text-sm text-[var(--text-muted)]">
            Select a payroll run to review discrepancies, approve, close, export, or reconcile payments.
          </div>
        ) : (
          <>
            {/* Run Header & Workflow Actions */}
            <section className="keka-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                      {activeRun.label}
                    </h2>
                    <StatusTag tone={(STATUS_META[activeRun.status] ?? STATUS_META.DRAFT!).tone}>
                      {(STATUS_META[activeRun.status] ?? STATUS_META.DRAFT!).label}
                    </StatusTag>
                    {detail.selectedRevisionNumber ? (
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                        Rev {detail.selectedRevisionNumber}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)] tnum">
                    {activeRun.periodStart} to {activeRun.periodEnd} · {activeRun.scopeLabel} ·{" "}
                    {activeRun.employeeCount} employee{activeRun.employeeCount === 1 ? "" : "s"} · {activeRun.roundingRule} · {activeRun.timezone}
                  </p>
                </div>

                {/* Revision switcher if historical revisions exist */}
                {detail.revisions.length > 1 && (
                  <select
                    aria-label="Select finalized revision"
                    value={detail.selectedRevisionNumber ?? ""}
                    onChange={(e) => setSelectedRev(Number(e.target.value))}
                    className="rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs font-semibold"
                  >
                    {detail.revisions.map((rev) => (
                      <option key={rev.id} value={rev.revisionNumber}>
                        Rev {rev.revisionNumber} {rev.isCurrent ? "(Current)" : "(Historical)"}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Stale & Drift Banners */}
              {detail.isStaleSinceReview && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-3 text-xs text-[var(--warn-text)]"
                >
                  <strong>Inputs changed after review.</strong> Click{" "}
                  <strong>Review payroll</strong> again to refresh the calculation before approving or closing.
                </div>
              )}
              {detail.hasPostCloseInputDrift && isClosed && (
                <div className="rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                  Source attendance, leave, or pay rates changed after Rev {detail.selectedRevisionNumber} was closed.
                  Your closed totals, statements, and Excel export remain <strong>locked and unchanged</strong>. Use a
                  late correction below if you need to adjust pay.
                </div>
              )}

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                {props.canReview && !isClosed && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction("review", {}, "Payroll inputs reviewed and discrepancies refreshed.")
                    }
                    className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                  >
                    Review payroll
                  </button>
                )}
                {props.canApprove && activeRun.status === "IN_REVIEW" && (
                  <button
                    type="button"
                    disabled={busy || detail.isStaleSinceReview || blockers.length > 0}
                    onClick={() =>
                      void runAction("approve", {}, "Payroll run approved and ready to close.")
                    }
                    className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Approve payroll
                  </button>
                )}
                {props.canClose && activeRun.status === "APPROVED" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      placeholder="Close note (optional)"
                      value={closeNotes}
                      onChange={(e) => setCloseNotes(e.target.value)}
                      className="h-[38px] rounded-[8px] border border-[var(--border-strong)] px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || detail.isStaleSinceReview || blockers.length > 0}
                      onClick={() =>
                        void runAction(
                          "close",
                          { notes: closeNotes.trim() || undefined },
                          "Payroll closed, locked, and statements generated.",
                        )
                      }
                      className="inline-flex h-[38px] items-center rounded-[8px] bg-[#1E1B4B] px-4 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50"
                    >
                      Close payroll
                    </button>
                  </div>
                )}
                {props.canExport && hasAnyRevision && (
                  <a
                    href={`/api/v1/payroll/runs/${activeRun.id}/export${detail.selectedRevisionNumber ? `?revision=${detail.selectedRevisionNumber}` : ""}`}
                    className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                  >
                    Download Excel (Rev {detail.selectedRevisionNumber})
                  </a>
                )}
                {activeRun.status !== "CLOSED" && blockers.length > 0 && (
                  <span className="ml-auto text-xs font-semibold text-[var(--err-text)]">
                    Resolve {blockers.length} blocker{blockers.length === 1 ? "" : "s"} before closing
                  </span>
                )}
              </div>

              {/* Audit metadata strip */}
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[var(--text-muted)]">
                <span>Reviewed: {activeRun.reviewedByName ?? "—"}</span>
                <span>Approved: {activeRun.approvedByName ?? "—"}</span>
                <span>Closed: {activeRun.closedByName ?? "—"}</span>
                {activeRun.reopenReason && (
                  <span className="text-[var(--warn-text)]">
                    Reopen reason: {activeRun.reopenReason}
                  </span>
                )}
              </div>
            </section>

            {/* Separated Totals Strip */}
            {(() => {
              const t = detail.reconciliation
                ? {
                    earnedMinor:
                      detail.revisions.find((r) => r.revisionNumber === detail.selectedRevisionNumber)
                        ?.totalNetPayableMinor !== undefined
                        ? detail.statements
                            .reduce((s, x) => s + BigInt(x.earnedMinor), 0n)
                            .toString()
                        : activeRun.totals.earnedMinor,
                    adjMinor: detail.statements
                      .reduce((s, x) => s + BigInt(x.adjustmentsNetMinor), 0n)
                      .toString(),
                    netMinor: detail.reconciliation.netPayableMinor,
                    paidMinor: detail.reconciliation.paymentsRecordedMinor,
                    remMinor: detail.reconciliation.remainingBalanceMinor,
                  }
                : {
                    earnedMinor: detail.liveDraftSnapshot.totals.earnedMinor,
                    adjMinor: detail.liveDraftSnapshot.totals.adjustmentsNetMinor,
                    netMinor: detail.liveDraftSnapshot.totals.netPayableMinor,
                    paidMinor: detail.liveDraftSnapshot.totals.paymentsMinor,
                    remMinor: detail.liveDraftSnapshot.totals.remainingDuesMinor,
                  };
              return (
                <section className="keka-card grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] overflow-hidden text-xs">
                  <div className="p-3.5">
                    <p className="text-[var(--text-muted)]">Earned</p>
                    <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                      {fmt(t.earnedMinor, currency)}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[var(--text-muted)]">Adjustments</p>
                    <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                      {fmt(t.adjMinor, currency)}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[var(--text-muted)]">
                      {isClosed ? "Approved net pay" : "Net payable"}
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                      {fmt(t.netMinor, currency)}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[var(--text-muted)]">Payments recorded</p>
                    <p className="mt-0.5 text-sm font-bold text-[var(--ok-text)] tnum">
                      {fmt(t.paidMinor, currency)}
                    </p>
                  </div>
                  <div className="p-3.5 col-span-2 sm:col-span-1">
                    <p className="text-[var(--text-muted)]">Remaining balance</p>
                    <p
                      className={`mt-0.5 text-sm font-bold tnum ${
                        BigInt(t.remMinor) < 0n
                          ? "text-[var(--err-text)]"
                          : "text-[var(--accent)]"
                      }`}
                    >
                      {fmt(t.remMinor, currency)}
                    </p>
                  </div>
                </section>
              );
            })()}

            {/* Reconciliation warnings */}
            {detail.reconciliation &&
              (detail.reconciliation.duplicateReferences.length > 0 ||
                detail.reconciliation.overpaymentCount > 0) && (
                <div className="rounded-[10px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-3 text-xs text-[var(--warn-text)] space-y-1">
                  {detail.reconciliation.duplicateReferences.length > 0 && (
                    <p>
                      <strong>Duplicate payment reference detected:</strong>{" "}
                      {detail.reconciliation.duplicateReferences.join(", ")}. Review payments below.
                    </p>
                  )}
                  {detail.reconciliation.overpaymentCount > 0 && (
                    <p>
                      <strong>Overpayment flagged:</strong>{" "}
                      {detail.reconciliation.overpaymentCount} employee(s) have recorded payments exceeding approved net pay.
                      Approved payable remains unchanged.
                    </p>
                  )}
                </div>
              )}

            {/* Discrepancies Panel (Draft/Review/Approved/Reopened) */}
            {activeRun.status !== "CLOSED" &&
              (blockers.length > 0 || warnings.length > 0) && (
                <section className="keka-card overflow-hidden">
                  <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-primary)]">
                      Resolve discrepancies ({blockers.length} blocker{blockers.length === 1 ? "" : "s"}, {warnings.length} warning{warnings.length === 1 ? "" : "s"})
                    </h3>
                  </div>
                  <ul className="divide-y divide-[var(--border)]">
                    {[...blockers, ...warnings].map((d, idx) => (
                      <li
                        key={`${d.code}-${d.employeeId}-${d.workDate ?? idx}`}
                        className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusTag tone={d.severity === "BLOCKER" ? "err" : "warn"}>
                              {d.severity === "BLOCKER" ? "Blocks close" : "Warning"}
                            </StatusTag>
                            <span className="font-semibold text-[var(--text-primary)]">
                              {d.employeeName} ({d.employeeCode})
                            </span>
                          </div>
                          <p className="text-[var(--text-primary)]">{d.message}</p>
                          <p className="text-[var(--text-muted)]">{d.nextAction}</p>
                        </div>
                        <Link
                          href={d.href}
                          className="shrink-0 inline-flex h-[32px] items-center rounded-[7px] border border-[var(--border-strong)] bg-white px-3 text-[11.5px] font-semibold text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
                        >
                          Open →
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

            {/* Employee Breakdown & Statements */}
            <section className="keka-card overflow-hidden">
              <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
                <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-primary)]">
                  {hasAnyRevision && isClosed
                    ? `Finalized employees — Rev ${detail.selectedRevisionNumber}`
                    : "Included employees & calculation breakdown"}
                </h3>
              </div>

              <div className="divide-y divide-[var(--border)]">
                {(isClosed && hasAnyRevision
                  ? detail.statements.map((s) => ({
                      key: s.id,
                      employeeId: s.employeeId,
                      employeeName: s.employeeName,
                      employeeCode: s.employeeCode,
                      workplaceName: s.workplaceName,
                      rateSummary: s.rateSummary,
                      earnedMinor: s.earnedMinor,
                      adjMinor: s.adjustmentsNetMinor,
                      netMinor: s.netPayableMinor,
                      paidMinor: s.paymentsRecordedMinor,
                      remMinor: s.remainingBalanceMinor,
                      statementId: s.id as string | null,
                      lines: s.lines,
                      overpay: s.hasOverpaymentWarning,
                      dupRef: s.hasDuplicateRefWarning,
                    }))
                  : detail.liveDraftSnapshot.employees.map((e) => ({
                      key: e.employeeId,
                      employeeId: e.employeeId,
                      employeeName: e.employeeName,
                      employeeCode: e.employeeCode,
                      workplaceName: e.workplaceName,
                      rateSummary: e.rateSummary,
                      earnedMinor: e.earnedMinor,
                      adjMinor: e.adjustmentsNetMinor,
                      netMinor: e.netPayableMinor,
                      paidMinor: e.paymentsMinor,
                      remMinor: e.remainingDuesMinor,
                      statementId: null as string | null,
                      lines: e.lines,
                      overpay: false,
                      dupRef: false,
                    }))
                ).map((row) => {
                  const open = expandedEmpId === row.employeeId;
                  return (
                    <div key={row.key} className="px-4 py-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[var(--text-primary)]">
                              {row.employeeName}{" "}
                              <span className="font-mono text-xs font-normal text-[var(--text-muted)]">
                                {row.employeeCode}
                              </span>
                            </p>
                            {row.overpay && <StatusTag tone="err">Overpaid</StatusTag>}
                            {row.dupRef && <StatusTag tone="warn">Duplicate ref</StatusTag>}
                          </div>
                          <p className="text-xs text-[var(--text-muted)]">
                            {row.workplaceName} · {row.rateSummary}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs tnum">
                          <div className="text-right">
                            <p className="text-[var(--text-muted)] text-[10.5px]">Net pay</p>
                            <p className="font-mono font-bold text-[var(--text-primary)]">
                              {fmt(row.netMinor, currency)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[var(--text-muted)] text-[10.5px]">Paid</p>
                            <p className="font-mono font-bold text-[var(--ok-text)]">
                              {fmt(row.paidMinor, currency)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[var(--text-muted)] text-[10.5px]">Balance</p>
                            <p className="font-mono font-bold text-[var(--accent)]">
                              {fmt(row.remMinor, currency)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setExpandedEmpId(open ? "" : row.employeeId)}
                            className="rounded-[7px] border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
                          >
                            {open ? "Hide" : "Trace"}
                          </button>
                          {row.statementId && (
                            <Link
                              href={`/payroll/statements/${row.statementId}`}
                              className="rounded-[7px] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                            >
                              Statement →
                            </Link>
                          )}
                        </div>
                      </div>

                      {open && (
                        <div className="mt-2 rounded-[9px] bg-[var(--surface-subtle)] divide-y divide-[var(--border)] px-3">
                          {row.lines.length === 0 ? (
                            <p className="py-2 text-xs text-[var(--text-muted)]">
                              No calculated lines yet (check missing pay rate or finalized hours).
                            </p>
                          ) : (
                            row.lines.map((l) => (
                              <div
                                key={l.key}
                                className="flex flex-wrap items-start justify-between gap-2 py-2 text-xs"
                              >
                                <div>
                                  <p className="font-semibold text-[var(--text-primary)]">{l.label}</p>
                                  <p className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                                    {l.formula}
                                  </p>
                                  <p className="text-[11px] text-[var(--text-muted)]">{l.explanation}</p>
                                </div>
                                <span className="font-mono font-bold tnum">
                                  {fmt(l.amountMinor, l.currency)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Post-close reconciliation, payment recording, & controlled late corrections */}
            {isClosed && hasAnyRevision && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Record external payment */}
                {props.canRecordPayment && (
                  <form
                    onSubmit={(e) => void handleRecordPayment(e)}
                    className="keka-card p-4 space-y-3"
                  >
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      Record payment
                    </h3>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      Record bank or cash transfers made outside the app. Retries stay idempotent.
                    </p>
                    <select
                      aria-label="Employee to pay"
                      value={payEmpId}
                      onChange={(e) => setPayEmpId(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-2 text-xs"
                    >
                      {detail.statements.map((s) => (
                        <option key={s.employeeId} value={s.employeeId}>
                          {s.employeeName} (Due: {fmt(s.remainingBalanceMinor, s.currency)})
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        placeholder="Amount"
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                      />
                      <input
                        type="date"
                        required
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                        className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Transfer reference (e.g. UTR-2027-02)"
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      placeholder="Note (optional)"
                      value={payDesc}
                      onChange={(e) => setPayDesc(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="h-[38px] w-full rounded-[8px] bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      Record payment
                    </button>
                  </form>
                )}

                {/* Controlled late corrections */}
                <div className="keka-card p-4 space-y-4">
                  {props.canWriteLedger && (
                    <form onSubmit={(e) => void handleLaterCorrection(e)} className="space-y-2.5">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Late correction (later period)
                      </h3>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        Queue an adjustment into an open future period without changing Rev {detail.selectedRevisionNumber}.
                      </p>
                      <select
                        aria-label="Employee for late correction"
                        value={corrEmpId}
                        onChange={(e) => setCorrEmpId(e.target.value)}
                        className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs"
                      >
                        {detail.statements.map((s) => (
                          <option key={s.employeeId} value={s.employeeId}>
                            {s.employeeName} ({s.employeeCode})
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          aria-label="Correction type"
                          value={corrType}
                          onChange={(e) =>
                            setCorrType(e.target.value as typeof corrType)
                          }
                          className="rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="ALLOWANCE">Allowance (+)</option>
                          <option value="INCENTIVE">Incentive (+)</option>
                          <option value="REIMBURSEMENT">Reimbursement (+)</option>
                          <option value="DEDUCTION">Deduction (−)</option>
                        </select>
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          placeholder="Amount"
                          value={corrAmount}
                          onChange={(e) => setCorrAmount(e.target.value)}
                          className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          required
                          value={corrStart}
                          onChange={(e) => setCorrStart(e.target.value)}
                          className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                        />
                        <input
                          type="date"
                          required
                          value={corrEnd}
                          onChange={(e) => setCorrEnd(e.target.value)}
                          className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs tnum"
                        />
                      </div>
                      <input
                        type="text"
                        required
                        minLength={5}
                        placeholder="Required reason for adjustment"
                        value={corrReason}
                        onChange={(e) => setCorrReason(e.target.value)}
                        className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="h-[36px] w-full rounded-[8px] border border-[var(--border-strong)] bg-white text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                      >
                        Add adjustment to later period
                      </button>
                    </form>
                  )}

                  {props.canClose && (
                    <div className="border-t border-[var(--border)] pt-3 space-y-2">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">
                        Reopen for new revision
                      </h4>
                      <input
                        type="text"
                        placeholder="Reason to reopen closed run (min 5 chars)"
                        value={reopenReason}
                        onChange={(e) => setReopenReason(e.target.value)}
                        className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy || reopenReason.trim().length < 5}
                        onClick={() =>
                          void runAction(
                            "reopen",
                            { reason: reopenReason.trim() },
                            "Payroll reopened. Previous revision and recorded payments remain preserved.",
                          ).then(() => setReopenReason(""))
                        }
                        className="h-[34px] w-full rounded-[8px] border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs font-semibold text-[var(--warn-text)] disabled:opacity-50"
                      >
                        Reopen run
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Payment & Correction History */}
            {(detail.payments.length > 0 || detail.corrections.length > 0) && (
              <section className="keka-card divide-y divide-[var(--border)] overflow-hidden text-xs">
                {detail.payments.length > 0 && (
                  <div className="p-4 space-y-2">
                    <h3 className="font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      Recorded payments ({detail.payments.length})
                    </h3>
                    <div className="space-y-1.5">
                      {detail.payments.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-subtle)] px-3 py-2"
                        >
                          <div>
                            <span className="font-semibold text-[var(--text-primary)]">
                              {p.employeeName}
                            </span>{" "}
                            · <span className="font-mono text-[var(--text-muted)]">{p.effectiveDate}</span>
                            {p.reference ? ` · Ref: ${p.reference}` : ""}
                            {p.isDuplicateReference && (
                              <span className="ml-2 font-semibold text-[var(--warn-text)]">
                                (Duplicate ref)
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-[var(--ok-text)] tnum">
                            {fmt(p.amountMinor, p.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {detail.corrections.length > 0 && (
                  <div className="p-4 space-y-2">
                    <h3 className="font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      Post-close corrections ({detail.corrections.length})
                    </h3>
                    <div className="space-y-1.5">
                      {detail.corrections.map((c) => (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-subtle)] px-3 py-2"
                        >
                          <div>
                            <StatusTag tone="warn">
                              {c.correctionMode === "LATER_PERIOD_ADJUSTMENT"
                                ? "Later period"
                                : "Reopened revision"}
                            </StatusTag>{" "}
                            <span className="font-semibold text-[var(--text-primary)]">
                              {c.employeeName}
                            </span>
                            <p className="mt-0.5 text-[var(--text-secondary)]">
                              {c.reason}
                              {c.targetPeriodStart
                                ? ` · Applied to ${c.targetPeriodStart}–${c.targetPeriodEnd}`
                                : ""}
                            </p>
                          </div>
                          {c.amountMinor && c.currency && (
                            <span className="font-mono font-bold tnum">
                              {fmt(c.amountMinor, c.currency)}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
