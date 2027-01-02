"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { StatusTag } from "@/components/editorial-ui";
import {
  PayrollRunsPanel,
  type PayrollRunSummaryRow,
} from "@/components/payroll-runs-panel";
import type { SerializedPayPreview } from "@/modules/payroll/service";
import { formatMinorUnits } from "@/modules/shared/money";

interface PayRateRow {
  id: string;
  employeeId: string;
  rateType: "MONTHLY" | "HOURLY";
  amountMinor: string;
  currency: string;
  overtimeMultiplierBps: number;
  standardDailyMinutes: number;
  prorationMethod: string;
  roundingRule: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    workplaceName: string;
  };
  createdByName: string | null;
}

interface LedgerRow {
  id: string;
  employeeId: string;
  entryClass: "WAGE" | "ADJUSTMENT" | "PAYMENT";
  entryType: string;
  amountMinor: string;
  currency: string;
  effectiveDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  description: string;
  reference: string | null;
  idempotencyKey: string;
  employee: { id: string; employeeCode: string; fullName: string };
  actorName: string | null;
}

interface EmployeeOption {
  id: string;
  employeeCode: string;
  fullName: string;
  workplaceName: string;
}

interface PreviewResponse {
  periodStart: string;
  periodEnd: string;
  currency: string;
  employees: SerializedPayPreview[];
  summary: {
    totalEarnedMinor: string;
    totalAdjustmentsNetMinor: string;
    totalPaymentsMinor: string;
    totalAdvanceOutstandingMinor: string;
    totalRemainingDuesMinor: string;
  };
}

const ENTRY_TYPE_LABELS: Record<string, string> = {
  ALLOWANCE: "Allowance",
  INCENTIVE: "Incentive",
  DEDUCTION: "One-time deduction",
  ADVANCE_DISBURSED: "Salary advance issued",
  ADVANCE_REPAYMENT: "Advance repayment",
  REIMBURSEMENT: "Reimbursement",
  PARTIAL_PAYMENT: "Partial payment",
  SALARY_SETTLEMENT: "Salary settlement",
  REGULAR_EARNINGS: "Regular earnings",
  OVERTIME_EARNINGS: "Approved overtime",
  UNPAID_LEAVE_DEDUCTION: "Unpaid leave deduction",
};

const PRORATION_LABELS: Record<string, string> = {
  CALENDAR_DAYS: "Calendar days",
  WORKING_DAYS: "Working days (Mon–Fri)",
  FIXED_30_DAYS: "Fixed 30-day month",
};

function fmt(minorStr: string, currency: string): string {
  return formatMinorUnits({ amountMinor: BigInt(minorStr), currency });
}

/** Parses major-unit user input like "45000.50" into exact integer minor units string ("4500050") without floats. */
function majorToMinorString(raw: string): string | null {
  const cleaned = raw.trim().replaceAll(",", "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.split(".");
  return `${whole}${frac.padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");
}

function makeClientKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${rand}`;
}

interface StatementSummaryRow {
  id: string;
  runLabel: string;
  revisionNumber: number;
  isCurrentRevision: boolean;
  periodStart: string;
  periodEnd: string;
  employeeCode: string;
  employeeName: string;
  workplaceName: string;
  currency: string;
  earnedMinor: string;
  netPayableMinor: string;
  paymentsRecordedMinor: string;
  remainingBalanceMinor: string;
}

export function PayrollClient(props: {
  payrollEnabled: boolean;
  initialTab?: string;
  canPreview: boolean;
  canReadRates: boolean;
  canWriteRates: boolean;
  canWriteLedger: boolean;
  canRunRead: boolean;
  canRunReview: boolean;
  canRunApprove: boolean;
  canRunClose: boolean;
  canExport: boolean;
  canRecordPayment: boolean;
  initialPeriodStart: string;
  initialPeriodEnd: string;
  initialPreview: PreviewResponse | null;
  initialRuns: PayrollRunSummaryRow[];
  initialStatements: StatementSummaryRow[];
  workplaces: Array<{ id: string; name: string }>;
  initialRates: PayRateRow[];
  initialLedger: LedgerRow[];
  employees: EmployeeOption[];
}) {
  const router = useRouter();
  type TabKey = "runs" | "preview" | "rates" | "ledger" | "statements";
  const resolveDefaultTab = (): TabKey => {
    if (
      props.initialTab === "runs" ||
      props.initialTab === "preview" ||
      props.initialTab === "rates" ||
      props.initialTab === "ledger" ||
      props.initialTab === "statements"
    ) {
      if (props.initialTab === "runs" && props.canRunRead) return "runs";
      if (props.initialTab === "preview" && props.canPreview) return "preview";
      if (props.initialTab === "rates" && props.canReadRates) return "rates";
      if (props.initialTab === "statements") return "statements";
      if (props.initialTab === "ledger") return "ledger";
    }
    return props.canRunRead ? "runs" : "statements";
  };
  const [tab, setTab] = useState<TabKey>(resolveDefaultTab);

  // Preview state
  const [periodStart, setPeriodStart] = useState(props.initialPeriodStart);
  const [periodEnd, setPeriodEnd] = useState(props.initialPeriodEnd);
  const [preview, setPreview] = useState<PreviewResponse | null>(
    props.initialPreview,
  );
  const [selectedEmpId, setSelectedEmpId] = useState<string>(
    props.initialPreview?.employees[0]?.employeeId ?? "",
  );
  const [previewBusy, setPreviewBusy] = useState(false);

  // Rate form state
  const [rateEmpId, setRateEmpId] = useState(props.employees[0]?.id ?? "");
  const [rateType, setRateType] = useState<"MONTHLY" | "HOURLY">("MONTHLY");
  const [rateAmountMajor, setRateAmountMajor] = useState("");
  const [rateOtMultiplier, setRateOtMultiplier] = useState("1.50");
  const [rateProration, setRateProration] = useState<
    "CALENDAR_DAYS" | "WORKING_DAYS" | "FIXED_30_DAYS"
  >("CALENDAR_DAYS");
  const [rateRounding, setRateRounding] = useState<
    "HALF_UP" | "HALF_EVEN" | "DOWN" | "UP"
  >("HALF_UP");
  const [rateFrom, setRateFrom] = useState(props.initialPeriodStart);
  const [rateTo, setRateTo] = useState("");
  const [rateReason, setRateReason] = useState("Annual revision");
  const [supersedeOpenEnded, setSupersedeOpenEnded] = useState(true);

  // Ledger form state
  const [ledEmpId, setLedEmpId] = useState(props.employees[0]?.id ?? "");
  const [ledType, setLedType] = useState("ALLOWANCE");
  const [ledAmountMajor, setLedAmountMajor] = useState("");
  const [ledEffectiveDate, setLedEffectiveDate] = useState(
    props.initialPeriodEnd,
  );
  const [ledDescription, setLedDescription] = useState("");
  const [ledReference, setLedReference] = useState("");
  const [ledIdemKey, setLedIdemKey] = useState(() => makeClientKey("ui-ledger"));

  const [ledgerFilterEmpId, setLedgerFilterEmpId] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedPreview =
    preview?.employees.find((e) => e.employeeId === selectedEmpId) ??
    preview?.employees[0] ??
    null;

  const filteredLedger = props.initialLedger.filter((entry) => {
    if (ledgerFilterEmpId === "ALL") return true;
    return entry.employeeId === ledgerFilterEmpId;
  });

  async function runPreview(e?: FormEvent) {
    if (e) e.preventDefault();
    setPreviewBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/payroll/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ periodStart, periodEnd }),
      });
      const body = (await res.json().catch(() => ({}))) as PreviewResponse & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not run pay preview.");
        return;
      }
      setPreview(body);
      if (
        body.employees.length > 0 &&
        !body.employees.some((emp) => emp.employeeId === selectedEmpId)
      ) {
        setSelectedEmpId(body.employees[0]!.employeeId);
      }
    } finally {
      setPreviewBusy(false);
    }
  }

  async function handleSaveRate(e: FormEvent) {
    e.preventDefault();
    const amountMinor = majorToMinorString(rateAmountMajor);
    if (!amountMinor || amountMinor === "0") {
      setError("Enter a valid positive amount (up to 2 decimal places).");
      return;
    }
    const otBps = Math.round(Number(rateOtMultiplier) * 10000);
    if (!Number.isFinite(otBps) || otBps < 10000 || otBps > 50000) {
      setError("Overtime multiplier must be between 1.00 and 5.00.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/payroll/rates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId: rateEmpId,
          rateType,
          amountMinor,
          overtimeMultiplierBps: otBps,
          prorationMethod: rateProration,
          roundingRule: rateRounding,
          effectiveFrom: rateFrom,
          effectiveTo: rateTo || null,
          supersedeOpenEnded,
          reason: rateReason.trim() || "Rate update",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not save pay rate.");
        return;
      }
      setRateAmountMajor("");
      setNotice("Pay rate saved to effective-dated history.");
      router.refresh();
      if (props.canPreview) void runPreview();
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordLedger(e: FormEvent) {
    e.preventDefault();
    const amountMinor = majorToMinorString(ledAmountMajor);
    if (!amountMinor || amountMinor === "0") {
      setError("Enter a valid positive amount (up to 2 decimal places).");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/payroll/ledger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId: ledEmpId,
          entryType: ledType,
          amountMinor,
          effectiveDate: ledEffectiveDate,
          periodStart,
          periodEnd,
          description: ledDescription.trim(),
          reference: ledReference.trim() || undefined,
          idempotencyKey: ledIdemKey,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        duplicate?: boolean;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not record ledger entry.");
        return;
      }
      setLedAmountMajor("");
      setLedDescription("");
      setLedReference("");
      setLedIdemKey(makeClientKey("ui-ledger"));
      setNotice(
        body.duplicate
          ? "Duplicate request detected — existing ledger entry preserved."
          : "Entry recorded in the employee financial ledger.",
      );
      router.refresh();
      if (props.canPreview) void runPreview();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            {props.canRunRead
              ? "Payroll, closing & reconciliation"
              : "My pay statements & ledger"}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {props.canRunRead
              ? "Review discrepancies, approve and close locked periods, export Excel, reconcile external payments, and handle late corrections."
              : "View your approved pay statements, recorded payments, and remaining balances."}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Payroll sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-[9px] border border-[var(--border)] bg-white p-1 text-xs font-semibold"
        >
          {props.canRunRead && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "runs"}
              onClick={() => setTab("runs")}
              className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
                tab === "runs"
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Payroll runs ({props.initialRuns.length})
            </button>
          )}
          {props.canPreview && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "preview"}
              onClick={() => setTab("preview")}
              className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
                tab === "preview"
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Pay preview
            </button>
          )}
          {props.canReadRates && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rates"}
              onClick={() => setTab("rates")}
              className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
                tab === "rates"
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Pay rates ({props.initialRates.length})
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === "statements"}
            onClick={() => setTab("statements")}
            className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
              tab === "statements"
                ? "bg-[var(--accent)] text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {props.canRunRead
              ? `Statements (${props.initialStatements.length})`
              : `My statements (${props.initialStatements.length})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ledger"}
            onClick={() => setTab("ledger")}
            className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
              tab === "ledger"
                ? "bg-[var(--accent)] text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            Ledger ({props.initialLedger.length})
          </button>
        </div>
      </header>

      {!props.payrollEnabled && (
        <div className="rounded-[10px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-3 text-sm text-[var(--warn-text)]">
          The payroll module is currently turned off in Settings. Historical
          entries remain visible, and new rate or ledger changes are blocked.
        </div>
      )}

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

      {/* TAB: PAYROLL RUNS (Phase 10) */}
      {tab === "runs" && props.canRunRead && (
        <PayrollRunsPanel
          initialRuns={props.initialRuns}
          workplaces={props.workplaces}
          payrollEnabled={props.payrollEnabled}
          canReview={props.canRunReview}
          canApprove={props.canRunApprove}
          canClose={props.canRunClose}
          canExport={props.canExport}
          canRecordPayment={props.canRecordPayment}
          canWriteLedger={props.canWriteLedger}
          defaultPeriodStart={props.initialPeriodStart}
          defaultPeriodEnd={props.initialPeriodEnd}
          onNotice={(m) => {
            setError(null);
            setNotice(m);
            router.refresh();
          }}
          onError={(m) => setError(m)}
        />
      )}

      {/* TAB: STATEMENTS (Phase 10 — phone-friendly cards) */}
      {tab === "statements" && (
        <div className="space-y-3">
          {props.initialStatements.length === 0 ? (
            <div className="keka-card p-10 text-center text-sm text-[var(--text-muted)]">
              No finalized pay statements are available yet. Statements appear here once a payroll period is closed and locked.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {props.initialStatements.map((s) => (
                <article key={s.id} className="keka-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[var(--text-primary)]">
                        {s.employeeName}{" "}
                        <span className="font-mono text-xs font-normal text-[var(--text-muted)]">
                          {s.employeeCode}
                        </span>
                      </p>
                      <p className="text-xs text-[var(--text-muted)] tnum">
                        {s.periodStart} to {s.periodEnd} · {s.workplaceName}
                      </p>
                    </div>
                    <StatusTag tone={s.isCurrentRevision ? "ok" : "warn"}>
                      Rev {s.revisionNumber}
                      {s.isCurrentRevision ? "" : " (Old)"}
                    </StatusTag>
                  </div>
                  <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-2.5 text-xs tnum">
                    <div>
                      <p className="text-[var(--text-muted)] text-[10.5px]">Net pay</p>
                      <p className="font-mono font-bold text-[var(--text-primary)]">
                        {fmt(s.netPayableMinor, s.currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[var(--text-muted)] text-[10.5px]">Paid</p>
                      <p className="font-mono font-bold text-[var(--ok-text)]">
                        {fmt(s.paymentsRecordedMinor, s.currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[var(--text-muted)] text-[10.5px]">Balance</p>
                      <p className="font-mono font-bold text-[var(--accent)]">
                        {fmt(s.remainingBalanceMinor, s.currency)}
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Link
                      href={`/payroll/statements/${s.id}`}
                      className="inline-flex h-[34px] items-center rounded-[8px] bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      Open statement →
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: PAY PREVIEW */}
      {tab === "preview" && props.canPreview && preview && (
        <div className="space-y-5">
          {/* Period filter bar */}
          <form
            onSubmit={(e) => void runPreview(e)}
            className="keka-card flex flex-wrap items-end gap-3 p-4"
          >
            <div>
              <label
                htmlFor="pay-period-start"
                className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]"
              >
                Period start
              </label>
              <input
                id="pay-period-start"
                type="date"
                required
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="mt-1 rounded-[8px] border border-[var(--border-strong)] px-3 py-1.5 text-sm tnum"
              />
            </div>
            <div>
              <label
                htmlFor="pay-period-end"
                className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]"
              >
                Period end
              </label>
              <input
                id="pay-period-end"
                type="date"
                required
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="mt-1 rounded-[8px] border border-[var(--border-strong)] px-3 py-1.5 text-sm tnum"
              />
            </div>
            <button
              type="submit"
              disabled={previewBusy}
              className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {previewBusy ? "Calculating…" : "Run preview"}
            </button>
            <p className="ml-auto text-xs text-[var(--text-muted)]">
              Preview is repeatable and uses approved Phase 6 hours &amp; Phase 7 leave.
            </p>
          </form>

          {/* 5-bucket summary bar */}
          <section className="keka-card grid grid-cols-2 divide-y lg:grid-cols-5 lg:divide-y-0 lg:divide-x divide-[var(--border)] overflow-hidden">
            {[
              {
                label: "Earned (Wages)",
                val: fmt(preview.summary.totalEarnedMinor, preview.currency),
                tone: "text-[var(--text-primary)]",
              },
              {
                label: "Adjustments (Net)",
                val: fmt(
                  preview.summary.totalAdjustmentsNetMinor,
                  preview.currency,
                ),
                tone: "text-[var(--text-primary)]",
              },
              {
                label: "Actual Payments",
                val: fmt(preview.summary.totalPaymentsMinor, preview.currency),
                tone: "text-[var(--ok-text)]",
              },
              {
                label: "Advance Outstanding",
                val: fmt(
                  preview.summary.totalAdvanceOutstandingMinor,
                  preview.currency,
                ),
                tone: "text-[var(--warn-text)]",
              },
              {
                label: "Remaining Dues",
                val: fmt(
                  preview.summary.totalRemainingDuesMinor,
                  preview.currency,
                ),
                tone: "text-[var(--accent)]",
              },
            ].map((s) => (
              <div key={s.label} className="px-4 py-4">
                <p className="text-[11px] font-medium text-[var(--text-muted)]">
                  {s.label}
                </p>
                <p className={`mt-1 text-[17px] font-bold tnum ${s.tone}`}>
                  {s.val}
                </p>
              </div>
            ))}
          </section>

          {preview.employees.length === 0 ? (
            <div className="keka-card border-dashed p-10 text-center text-sm text-[var(--text-secondary)]">
              No employees have pay rates or ledger entries for this period yet.
              Add a rate in the <strong>Pay rates</strong> tab to begin.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
              {/* Left employee selector queue */}
              <ul
                aria-label="Employees in pay preview"
                className="lg:col-span-4 space-y-2.5 min-w-0"
              >
                {preview.employees.map((emp) => {
                  const active = selectedPreview?.employeeId === emp.employeeId;
                  return (
                    <li key={emp.employeeId}>
                      <button
                        type="button"
                        data-testid={`payroll-emp-${emp.employeeCode}`}
                        onClick={() => setSelectedEmpId(emp.employeeId)}
                        className={`w-full text-left keka-card p-4 transition-all ${
                          active
                            ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[#FAFBFF]"
                            : "hover:border-[var(--color-brand-indigo-border)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                              {emp.employeeName}
                            </p>
                            <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                              {emp.workplaceName} · {emp.rateSummary}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono text-[12px] font-bold text-[var(--accent)] tnum">
                            {fmt(emp.totals.remainingDuesMinor, emp.currency)}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)] tnum">
                          <span>Earned {fmt(emp.totals.earnedMinor, emp.currency)}</span>
                          {BigInt(emp.totals.paymentsMinor) > 0n && (
                            <span className="text-[var(--ok-text)]">
                              Paid {fmt(emp.totals.paymentsMinor, emp.currency)}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {/* Right sticky detailed pay explanation */}
              {selectedPreview && (
                <section className="lg:col-span-8 lg:sticky lg:top-20 keka-card overflow-hidden min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-4">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                        {selectedPreview.periodStart} →{" "}
                        {selectedPreview.periodEnd}
                      </p>
                      <h2 className="mt-0.5 text-[19px] font-bold text-[var(--text-primary)]">
                        {selectedPreview.employeeName}{" "}
                        <span className="font-mono text-xs font-normal text-[var(--text-muted)]">
                          {selectedPreview.employeeCode}
                        </span>
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {selectedPreview.workplaceName} ·{" "}
                        {selectedPreview.rateSummary} · {selectedPreview.eligibleDays}{" "}
                        eligible of {selectedPreview.periodCalendarDays} days
                      </p>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Remaining dues
                      </p>
                      <p
                        data-testid="selected-remaining-dues"
                        className="text-[22px] font-bold text-[var(--accent)] tnum"
                      >
                        {fmt(
                          selectedPreview.totals.remainingDuesMinor,
                          selectedPreview.currency,
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Separated Buckets */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] border-b border-[var(--border)] text-xs">
                    <div className="px-4 py-3">
                      <p className="text-[var(--text-muted)]">Earned</p>
                      <p className="mt-0.5 font-bold text-[var(--text-primary)] tnum">
                        {fmt(
                          selectedPreview.totals.earnedMinor,
                          selectedPreview.currency,
                        )}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[var(--text-muted)]">Adjustments</p>
                      <p className="mt-0.5 font-bold text-[var(--text-primary)] tnum">
                        {fmt(
                          selectedPreview.totals.adjustmentsNetMinor,
                          selectedPreview.currency,
                        )}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[var(--text-muted)]">Paid so far</p>
                      <p className="mt-0.5 font-bold text-[var(--ok-text)] tnum">
                        {fmt(
                          selectedPreview.totals.paymentsMinor,
                          selectedPreview.currency,
                        )}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[var(--text-muted)]">
                        Advance balance
                      </p>
                      <p className="mt-0.5 font-bold text-[var(--warn-text)] tnum">
                        {fmt(
                          selectedPreview.totals.advanceOutstandingMinor,
                          selectedPreview.currency,
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Line-by-line calculation explanations */}
                  <div className="divide-y divide-[var(--border)]">
                    {selectedPreview.lines.map((line) => (
                      <div
                        key={line.key}
                        className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 hover:bg-[var(--surface-subtle)]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusTag
                              tone={
                                line.category === "EARNED"
                                  ? "teal"
                                  : line.category === "PAYMENT"
                                    ? "ok"
                                    : line.category === "ADVANCE_INFO"
                                      ? "warn"
                                      : "neutral"
                              }
                            >
                              {line.category === "ADVANCE_INFO"
                                ? "Advance"
                                : line.category === "EARNED"
                                  ? "Earned"
                                  : line.category === "PAYMENT"
                                    ? "Payment"
                                    : "Adjustment"}
                            </StatusTag>
                            <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                              {line.label}
                            </p>
                          </div>
                          <p className="mt-1 font-mono text-[11px] text-[var(--text-secondary)]">
                            {line.formula}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {line.explanation}
                          </p>
                        </div>
                        <p
                          className={`shrink-0 font-mono text-[13.5px] font-bold tnum ${
                            line.category === "ADVANCE_INFO"
                              ? "text-[var(--warn-text)]"
                              : BigInt(line.amountMinor) < 0n
                                ? "text-[var(--err-text)]"
                                : "text-[var(--ok-text)]"
                          }`}
                        >
                          {line.category === "ADVANCE_INFO"
                            ? fmt(line.amountMinor, line.currency)
                            : fmt(line.amountMinor, line.currency)}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: PAY RATES */}
      {tab === "rates" && props.canReadRates && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {props.canWriteRates && (
            <form
              onSubmit={(e) => void handleSaveRate(e)}
              className="lg:col-span-4 lg:sticky lg:top-20 keka-card p-5 space-y-3.5"
            >
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
                Add effective-dated rate
              </h2>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Employee
                </label>
                <select
                  value={rateEmpId}
                  onChange={(e) => setRateEmpId(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                >
                  {props.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} ({e.employeeCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Rate type
                  </label>
                  <select
                    value={rateType}
                    onChange={(e) =>
                      setRateType(e.target.value as "MONTHLY" | "HOURLY")
                    }
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                  >
                    <option value="MONTHLY">Monthly salary</option>
                    <option value="HOURLY">Hourly rate</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Amount ({preview?.currency ?? "INR"})
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 30000.00"
                    value={rateAmountMajor}
                    onChange={(e) => setRateAmountMajor(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Effective from
                  </label>
                  <input
                    type="date"
                    required
                    value={rateFrom}
                    onChange={(e) => setRateFrom(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Effective to (optional)
                  </label>
                  <input
                    type="date"
                    value={rateTo}
                    onChange={(e) => setRateTo(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    OT ×
                  </label>
                  <input
                    type="text"
                    value={rateOtMultiplier}
                    onChange={(e) => setRateOtMultiplier(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-2 text-xs tnum"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Proration
                  </label>
                  <select
                    value={rateProration}
                    onChange={(e) =>
                      setRateProration(
                        e.target.value as
                          | "CALENDAR_DAYS"
                          | "WORKING_DAYS"
                          | "FIXED_30_DAYS",
                      )
                    }
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2 py-2 text-xs"
                  >
                    <option value="CALENDAR_DAYS">Calendar</option>
                    <option value="WORKING_DAYS">Working</option>
                    <option value="FIXED_30_DAYS">Fixed 30</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Rounding
                  </label>
                  <select
                    value={rateRounding}
                    onChange={(e) =>
                      setRateRounding(
                        e.target.value as
                          | "HALF_UP"
                          | "HALF_EVEN"
                          | "DOWN"
                          | "UP",
                      )
                    }
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2 py-2 text-xs"
                  >
                    <option value="HALF_UP">Half up</option>
                    <option value="HALF_EVEN">Half even</option>
                    <option value="DOWN">Down</option>
                    <option value="UP">Up</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Reason
                </label>
                <input
                  type="text"
                  required
                  value={rateReason}
                  onChange={(e) => setRateReason(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={supersedeOpenEnded}
                  onChange={(e) => setSupersedeOpenEnded(e.target.checked)}
                />
                Automatically end an earlier open-ended rate the day before
              </label>

              <button
                type="submit"
                disabled={busy || !props.payrollEnabled}
                className="h-[40px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Save pay rate
              </button>
            </form>
          )}

          <div
            className={`${props.canWriteRates ? "lg:col-span-8" : "lg:col-span-12"} keka-card overflow-x-auto`}
          >
            <table className="min-w-full divide-y divide-[var(--border)] text-left text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-3 py-3">Rate</th>
                  <th className="px-3 py-3">Rules</th>
                  <th className="px-3 py-3">Effective window</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {props.initialRates.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-10 text-center text-sm text-[var(--text-muted)]"
                    >
                      No pay rates configured yet.
                    </td>
                  </tr>
                ) : (
                  props.initialRates.map((r) => (
                    <tr key={r.id} className="hover:bg-[var(--surface-subtle)]">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[var(--text-primary)]">
                          {r.employee.fullName}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {r.employee.workplaceName} · {r.employee.employeeCode}
                        </p>
                      </td>
                      <td className="px-3 py-3 font-mono font-semibold text-[var(--accent)] tnum">
                        {fmt(r.amountMinor, r.currency)}
                        <span className="ml-1 font-sans text-[11px] font-normal text-[var(--text-muted)]">
                          /{r.rateType === "MONTHLY" ? "mo" : "hr"}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-[var(--text-secondary)]">
                        {(r.overtimeMultiplierBps / 10000).toFixed(2)}× OT ·{" "}
                        {PRORATION_LABELS[r.prorationMethod] ??
                          r.prorationMethod}{" "}
                        · {r.roundingRule}
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-[var(--text-secondary)] tnum whitespace-nowrap">
                        {r.effectiveFrom} → {r.effectiveTo ?? "ongoing"}
                      </td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">
                        {r.reason}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: EMPLOYEE LEDGER */}
      {tab === "ledger" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {props.canWriteLedger && (
            <form
              onSubmit={(e) => void handleRecordLedger(e)}
              className="lg:col-span-4 lg:sticky lg:top-20 keka-card p-5 space-y-3.5"
            >
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
                Record adjustment or payment
              </h2>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Employee
                </label>
                <select
                  value={ledEmpId}
                  onChange={(e) => setLedEmpId(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                >
                  {props.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} ({e.employeeCode})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Entry type
                </label>
                <select
                  value={ledType}
                  onChange={(e) => setLedType(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                >
                  <option value="ALLOWANCE">Allowance (+)</option>
                  <option value="INCENTIVE">Incentive (+)</option>
                  <option value="REIMBURSEMENT">Reimbursement (+)</option>
                  <option value="DEDUCTION">One-time deduction (−)</option>
                  <option value="ADVANCE_DISBURSED">
                    Salary advance issued (balance)
                  </option>
                  <option value="ADVANCE_REPAYMENT">
                    Advance repayment (− dues)
                  </option>
                  <option value="PARTIAL_PAYMENT">Partial payment (− dues)</option>
                  <option value="SALARY_SETTLEMENT">
                    Salary settlement (− dues)
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Amount ({preview?.currency ?? "INR"})
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2500.00"
                    value={ledAmountMajor}
                    onChange={(e) => setLedAmountMajor(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Effective date
                  </label>
                  <input
                    type="date"
                    required
                    value={ledEffectiveDate}
                    onChange={(e) => setLedEffectiveDate(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Description
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Travel reimbursement or mid-month advance"
                  value={ledDescription}
                  onChange={(e) => setLedDescription(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Reference (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. UPI-8834 or RCPT-12"
                  value={ledReference}
                  onChange={(e) => setLedReference(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={busy || !props.payrollEnabled}
                className="h-[40px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Record entry
              </button>
            </form>
          )}

          <div
            className={`${props.canWriteLedger ? "lg:col-span-8" : "lg:col-span-12"} space-y-3 min-w-0`}
          >
            {props.employees.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Filter ledger by employee"
                  value={ledgerFilterEmpId}
                  onChange={(e) => setLedgerFilterEmpId(e.target.value)}
                  className="rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-medium"
                >
                  <option value="ALL">All employees</option>
                  {props.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-[var(--text-muted)] tnum">
                  {filteredLedger.length} entr
                  {filteredLedger.length === 1 ? "y" : "ies"}
                </span>
              </div>
            )}

            {/* Mobile stacked ledger cards */}
            <div className="space-y-2.5 md:hidden">
              {filteredLedger.length === 0 ? (
                <div className="keka-card px-4 py-8 text-center text-sm text-[var(--text-muted)]">
                  No financial ledger entries recorded yet.
                </div>
              ) : (
                filteredLedger.map((entry) => (
                  <article key={entry.id} className="keka-card p-4 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <StatusTag
                          tone={
                            entry.entryClass === "PAYMENT"
                              ? "ok"
                              : entry.entryType === "ADVANCE_DISBURSED"
                                ? "warn"
                                : entry.entryClass === "WAGE"
                                  ? "teal"
                                  : "neutral"
                          }
                        >
                          {ENTRY_TYPE_LABELS[entry.entryType] ??
                            entry.entryType}
                        </StatusTag>
                        <p className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                          {entry.description}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-sm font-bold tnum ${
                          BigInt(entry.amountMinor) < 0n
                            ? "text-[var(--err-text)]"
                            : "text-[var(--ok-text)]"
                        }`}
                      >
                        {fmt(entry.amountMinor, entry.currency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-[11px] text-[var(--text-muted)]">
                      <span>
                        {entry.employee.fullName} ·{" "}
                        <span className="font-mono tnum">
                          {entry.effectiveDate}
                        </span>
                      </span>
                      {entry.reference && (
                        <span className="font-mono">Ref: {entry.reference}</span>
                      )}
                    </div>
                  </article>
                ))
              )}
            </div>

            {/* Desktop ledger table */}
            <div className="hidden md:block keka-card overflow-x-auto">
              <table className="min-w-full divide-y divide-[var(--border)] text-left text-xs">
                <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-3 py-3">Employee</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Description</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredLedger.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-10 text-center text-sm text-[var(--text-muted)]"
                      >
                        No financial ledger entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredLedger.map((entry) => (
                      <tr
                        key={entry.id}
                        className="hover:bg-[var(--surface-subtle)]"
                      >
                        <td className="px-4 py-3 font-mono text-[11px] text-[var(--text-secondary)] tnum whitespace-nowrap">
                          {entry.effectiveDate}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                          {entry.employee.fullName}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <StatusTag
                            tone={
                              entry.entryClass === "PAYMENT"
                                ? "ok"
                                : entry.entryType === "ADVANCE_DISBURSED"
                                  ? "warn"
                                  : entry.entryClass === "WAGE"
                                    ? "teal"
                                    : "neutral"
                            }
                          >
                            {ENTRY_TYPE_LABELS[entry.entryType] ??
                              entry.entryType}
                          </StatusTag>
                        </td>
                        <td className="px-3 py-3 text-[var(--text-secondary)]">
                          <p>{entry.description}</p>
                          {entry.reference && (
                            <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                              Ref: {entry.reference}
                            </p>
                          )}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-bold tnum whitespace-nowrap ${
                            BigInt(entry.amountMinor) < 0n
                              ? "text-[var(--err-text)]"
                              : "text-[var(--ok-text)]"
                          }`}
                        >
                          {fmt(entry.amountMinor, entry.currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
