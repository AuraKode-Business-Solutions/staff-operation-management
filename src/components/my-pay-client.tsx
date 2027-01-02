"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusTag } from "@/components/editorial-ui";
import type { MyPayResponse } from "@/modules/payroll/my-pay-service";
import { formatMinorUnits } from "@/modules/shared/money";

function fmt(minorStr: string, currency: string): string {
  return formatMinorUnits({ amountMinor: BigInt(minorStr), currency });
}

function fmtMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function fmtDays(hundredths: number): string {
  const d = hundredths / 100;
  return `${d % 1 === 0 ? d.toFixed(0) : d.toFixed(1)} day${d === 1 ? "" : "s"}`;
}

function fmtCalculatedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function MyPayClient(props: { data: MyPayResponse }) {
  const router = useRouter();
  const { data } = props;

  if (!data.linked) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="border-b border-[var(--border)] pb-4">
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            My Pay
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {data.organizationName}
          </p>
        </header>
        <section className="keka-card p-6 space-y-3">
          <StatusTag tone="warn">No employee profile linked</StatusTag>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            {data.message}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link
              href="/home"
              className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Go to Home
            </Link>
            <Link
              href="/help#my-pay"
              className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent-soft)] px-4 text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              How My Pay works
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const idx = data.availablePeriods.findIndex((p) => p.period === data.period);
  const newerPeriod = idx > 0 ? data.availablePeriods[idx - 1] : null;
  const olderPeriod =
    idx >= 0 && idx < data.availablePeriods.length - 1
      ? data.availablePeriods[idx + 1]
      : null;

  function goToPeriod(period: string) {
    router.push(`/my-pay?period=${encodeURIComponent(period)}`);
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      {/* Header + Month Picker */}
      <header className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
            {data.organizationName} · {data.employee.workplaceName}
          </p>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            My Pay
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            {data.employee.fullName} ({data.employee.employeeCode}) · {data.periodLabel}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!olderPeriod}
            aria-label="Previous month"
            onClick={() => olderPeriod && goToPeriod(olderPeriod.period)}
            className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
          >
            ←
          </button>
          <select
            aria-label="Select pay period"
            value={data.period}
            onChange={(e) => goToPeriod(e.target.value)}
            className="h-[38px] min-w-[170px] rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            {data.availablePeriods.map((p) => (
              <option key={p.period} value={p.period}>
                {p.label} ({p.status === "FINAL" ? "Final" : "Open"})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!newerPeriod}
            aria-label="Next month"
            onClick={() => newerPeriod && goToPeriod(newerPeriod.period)}
            className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
          >
            →
          </button>
        </div>
      </header>

      {/* Main Take-Home Summary Card */}
      <section className="keka-card overflow-hidden">
        <div
          className={`px-5 py-5 sm:px-6 border-b border-[var(--border)] ${
            data.mode === "FINAL"
              ? "bg-[#F0FDF4]"
              : data.mode === "UNAVAILABLE"
                ? "bg-[var(--warn-bg)]"
                : "bg-[#F5F7FF]"
          }`}
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusTag
                  tone={
                    data.mode === "FINAL"
                      ? "ok"
                      : data.mode === "UNAVAILABLE"
                        ? "warn"
                        : "teal"
                  }
                >
                  {data.mode === "FINAL"
                    ? `Final · Rev ${data.revisionNumber}`
                    : data.mode === "UNAVAILABLE"
                      ? "Rate needed"
                      : "Open period · Estimate"}
                </StatusTag>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  {data.periodStart} to {data.periodEnd}
                </span>
              </div>
              <h2 className="text-[18px] sm:text-[20px] font-bold text-[var(--text-primary)]">
                {data.headline}
              </h2>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {data.mode === "UNAVAILABLE" ? data.unavailableReason : data.subtext}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {data.mode === "FINAL"
                  ? `Finalized on ${fmtCalculatedTime(data.calculatedAt)}`
                  : `Last calculated ${fmtCalculatedTime(data.calculatedAt)}`}
              </p>
            </div>

            <div className="text-left sm:text-right shrink-0">
              {data.mode === "UNAVAILABLE" || !data.totals ? (
                <p
                  data-testid="my-pay-amount"
                  className="text-[20px] font-bold text-[var(--warn-text)]"
                >
                  Estimate unavailable
                </p>
              ) : (
                <>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    {data.mode === "FINAL" ? "Final take-home" : "Estimated take-home"}
                  </p>
                  <p
                    data-testid="my-pay-amount"
                    className="text-[28px] sm:text-[32px] font-bold leading-tight text-[var(--text-primary)] tnum"
                  >
                    {fmt(data.totals.takeHomeMinor, data.currency)}
                  </p>
                </>
              )}
              {data.statementId && (
                <Link
                  href={`/payroll/statements/${data.statementId}`}
                  className="mt-2 inline-flex h-[34px] items-center rounded-[8px] bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  Open finalized statement →
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Separated Paid / Still Owed / Advance Strip */}
        {data.totals && (
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] text-xs">
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Earned (pay &amp; OT)</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                {fmt(data.totals.earnedMinor, data.currency)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Adjustments (net)</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                {fmt(data.totals.adjustmentsNetMinor, data.currency)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Already paid</p>
              <p
                data-testid="my-pay-paid"
                className="mt-0.5 text-sm font-bold text-[var(--ok-text)] tnum"
              >
                {fmt(data.totals.paymentsRecordedMinor, data.currency)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Still owed</p>
              <p
                data-testid="my-pay-owed"
                className="mt-0.5 text-sm font-bold text-[var(--accent)] tnum"
              >
                {fmt(data.totals.stillOwedMinor, data.currency)}
              </p>
            </div>
          </div>
        )}

        {/* Advance balance bar (only when relevant) */}
        {data.totals &&
          (BigInt(data.totals.advanceOutstandingMinor) > 0n ||
            BigInt(data.totals.advancesIssuedInPeriodMinor) > 0n ||
            BigInt(data.totals.advanceRepaymentsMinor) > 0n) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--warn-bg)] px-5 py-3 text-xs text-[var(--warn-text)]">
              <span>
                <strong>Advance balance remaining:</strong>{" "}
                <span className="font-mono font-bold tnum">
                  {fmt(data.totals.advanceOutstandingMinor, data.currency)}
                </span>{" "}
                (repayments reduce this month&apos;s pay; advances issued are tracked separately here).
              </span>
              {BigInt(data.totals.advanceRepaymentsMinor) > 0n && (
                <span className="font-mono tnum">
                  Repaid this month: {fmt(data.totals.advanceRepaymentsMinor, data.currency)}
                </span>
              )}
            </div>
          )}
      </section>

      {/* Post-close corrections notice */}
      {data.corrections.length > 0 && (
        <section className="keka-card border-[var(--warn-border)] bg-[var(--warn-bg)] p-4 space-y-2 text-xs text-[var(--warn-text)]">
          <h3 className="font-bold uppercase tracking-[0.04em]">
            Corrections recorded after close
          </h3>
          <ul className="space-y-1.5">
            {data.corrections.map((c) => (
              <li key={c.id} className="rounded-[8px] bg-white/80 px-3 py-2 text-[var(--text-primary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {c.correctionMode === "LATER_PERIOD_ADJUSTMENT"
                      ? `Adjustment applied to ${c.targetPeriodLabel ?? "a later period"}`
                      : "Period reopened for a revised statement"}
                  </span>
                  {c.amountMinor && c.currency && (
                    <span className="font-mono font-bold tnum">
                      {fmt(c.amountMinor, c.currency)}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[var(--text-secondary)]">
                  {c.reason} — Original Revision {data.revisionNumber} statement remains preserved.
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Outstanding items kept strictly SEPARATE from estimate */}
      {data.outstandingItems.length > 0 && (
        <section className="keka-card overflow-hidden">
          <div className="border-b border-[var(--border)] bg-[var(--warn-bg)] px-5 py-3">
            <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--warn-text)]">
              Waiting for approval ({data.outstandingItems.length}) — not included in estimate yet
            </h3>
          </div>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {data.outstandingItems.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 px-5 py-3"
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-[var(--text-primary)]">{item.title}</p>
                  <p className="text-[var(--text-muted)]">{item.detail}</p>
                </div>
                <Link
                  href={item.href}
                  className="shrink-0 font-semibold text-[var(--accent)] hover:underline"
                >
                  View →
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Work & Leave Summary */}
      {data.mode !== "UNAVAILABLE" && (
        <section className="keka-card grid grid-cols-2 sm:grid-cols-4 gap-3 px-5 py-4 text-xs">
          <div>
            <p className="text-[var(--text-muted)]">Pay basis</p>
            <p className="font-semibold text-[var(--text-primary)]">{data.rateSummary}</p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">Eligible days</p>
            <p className="font-semibold text-[var(--text-primary)] tnum">
              {data.eligibleDays} of {data.periodCalendarDays}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">Approved work / OT</p>
            <p className="font-semibold text-[var(--text-primary)] tnum">
              {data.regularMinutesTotal > 0 ? fmtMinutes(data.regularMinutesTotal) : "Monthly"}
              {data.approvedOvertimeMinutesTotal > 0
                ? ` + ${fmtMinutes(data.approvedOvertimeMinutesTotal)} OT`
                : ""}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">Paid / Unpaid leave</p>
            <p className="font-semibold text-[var(--text-primary)] tnum">
              {fmtDays(data.paidLeaveHundredths)} paid · {fmtDays(data.unpaidLeaveHundredths)} unpaid
            </p>
          </div>
        </section>
      )}

      {/* Plain-language calculation breakdown (no double-display of payments) */}
      {data.lines.length > 0 && (
        <section className="keka-card overflow-hidden">
          <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-primary)]">
              How this amount was calculated
            </h3>
            {data.paidLeaveHundredths > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">
                Paid leave ({fmtDays(data.paidLeaveHundredths)}) is already included in your base pay
              </span>
            )}
          </div>
          <div className="divide-y divide-[var(--border)]">
            {data.lines.map((line) => {
              const neg = BigInt(line.amountMinor) < 0n;
              return (
                <div
                  key={line.key}
                  className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0 space-y-0.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusTag
                        tone={
                          line.category === "EARNED"
                            ? "teal"
                            : line.category === "ADVANCE_INFO"
                              ? "warn"
                              : "neutral"
                        }
                      >
                        {line.category === "EARNED"
                          ? "Earned"
                          : line.category === "ADVANCE_INFO"
                            ? "Advance balance"
                            : "Adjustment"}
                      </StatusTag>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {line.label}
                      </p>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                      {line.formula}
                    </p>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      {line.explanation}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-sm font-bold tnum ${
                      line.category === "ADVANCE_INFO"
                        ? "text-[var(--warn-text)]"
                        : neg
                          ? "text-[var(--err-text)]"
                          : "text-[var(--ok-text)]"
                    }`}
                  >
                    {fmt(line.amountMinor, line.currency)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Recorded external payments (dedicated section) */}
      <section className="keka-card overflow-hidden">
        <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-3">
          <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-primary)]">
            Payments already recorded ({data.payments.length})
          </h3>
        </div>
        {data.payments.length === 0 ? (
          <p className="px-5 py-5 text-xs text-[var(--text-muted)]">
            No bank or cash payments have been recorded for {data.periodLabel} yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {data.payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
              >
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    {p.description}
                  </p>
                  <p className="font-mono text-[11px] text-[var(--text-muted)]">
                    {p.effectiveDate}
                    {p.reference ? ` · Ref: ${p.reference}` : ""}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-[var(--ok-text)] tnum">
                  {fmt(p.amountMinor, data.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Historical revisions switcher for closed periods */}
      {data.allRevisions.length > 1 && (
        <section className="keka-card p-4 space-y-2 text-xs">
          <h3 className="font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">
            All statement revisions for {data.periodLabel}
          </h3>
          <ul className="divide-y divide-[var(--border)]">
            {data.allRevisions.map((rev) => (
              <li
                key={rev.statementId}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span>
                  Revision {rev.revisionNumber}{" "}
                  {rev.isCurrent ? "(Current)" : "(Original historical)"} ·{" "}
                  <span className="font-mono font-bold tnum">
                    {fmt(rev.netPayableMinor, data.currency)}
                  </span>
                </span>
                <Link
                  href={`/payroll/statements/${rev.statementId}`}
                  className="font-semibold text-[var(--accent)] hover:underline"
                >
                  Open statement →
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
