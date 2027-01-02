import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { StatusTag } from "@/components/editorial-ui";
import { getStatementByIdForActor } from "@/modules/payroll/runs-service";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { formatMinorUnits } from "@/modules/shared/money";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

function fmt(minorStr: string, currency: string): string {
  return formatMinorUnits({ amountMinor: BigInt(minorStr), currency });
}

function fmtMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function fmtDays(hundredths: number): string {
  const days = hundredths / 100;
  return `${days % 1 === 0 ? days.toFixed(0) : days.toFixed(1)} day${days === 1 ? "" : "s"}`;
}

export default async function PayrollStatementPage(props: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/payroll?tab=statements");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { id } = await props.params;
  const prisma = getPrisma();
  const capMap = await getCapabilityMap(prisma, ctx.activeMembership.organizationId);
  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  let stmt: Awaited<ReturnType<typeof getStatementByIdForActor>> | null = null;
  let forbiddenMessage: string | null = null;
  try {
    stmt = await getStatementByIdForActor(
      prisma,
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      id,
    );
  } catch (err) {
    if (err instanceof AppError && err.code === "FORBIDDEN") {
      forbiddenMessage = err.message;
    } else if (err instanceof AppError && err.code === "NOT_FOUND") {
      notFound();
    } else {
      throw err;
    }
  }

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      {forbiddenMessage || !stmt ? (
        <div className="mx-auto max-w-2xl py-10 space-y-4">
          <div className="keka-card p-6 space-y-3 border-[var(--err-border)] bg-[var(--err-bg)]">
            <h1 className="text-xl font-bold text-[var(--err-text)]">
              Access denied
            </h1>
            <p className="text-sm text-[var(--err-text)]">
              {forbiddenMessage ?? "You do not have permission to view this pay statement."}
            </p>
            <Link
              href="/payroll?tab=statements"
              className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              ← Back to my statements
            </Link>
          </div>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-4xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/payroll?tab=statements"
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              ← Back to Payroll &amp; Statements
            </Link>
            <div className="flex items-center gap-2">
              <StatusTag tone={stmt.isCurrentRevision ? "ok" : "warn"}>
                Revision {stmt.revisionNumber}
                {stmt.isCurrentRevision ? " (Finalized)" : " (Historical)"}
              </StatusTag>
            </div>
          </div>

          <section className="keka-card overflow-hidden">
            <header className="bg-[var(--surface-subtle)] border-b border-[var(--border)] px-5 py-5 sm:px-7">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                Approved pay statement · {stmt.periodStart} to {stmt.periodEnd}
              </p>
              <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                    {stmt.employeeName}
                  </h1>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {stmt.employeeCode} · {stmt.workplaceName}
                    {stmt.departmentName ? ` · ${stmt.departmentName}` : ""} ·{" "}
                    {stmt.rateSummary}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    Remaining balance
                  </p>
                  <p className="text-[24px] font-bold text-[var(--accent)] tnum">
                    {fmt(stmt.remainingBalanceMinor, stmt.currency)}
                  </p>
                </div>
              </div>
            </header>

            {/* Key Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] border-b border-[var(--border)] text-xs">
              <div className="p-4">
                <p className="text-[var(--text-muted)]">Earned wages &amp; OT</p>
                <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                  {fmt(stmt.earnedMinor, stmt.currency)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[var(--text-muted)]">Net pay approved</p>
                <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)] tnum">
                  {fmt(stmt.netPayableMinor, stmt.currency)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[var(--text-muted)]">Payments recorded</p>
                <p className="mt-0.5 text-sm font-bold text-[var(--ok-text)] tnum">
                  {fmt(stmt.paymentsRecordedMinor, stmt.currency)}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[var(--text-muted)]">Advance balance</p>
                <p className="mt-0.5 text-sm font-bold text-[var(--warn-text)] tnum">
                  {fmt(stmt.advanceOutstandingMinor, stmt.currency)}
                </p>
              </div>
            </div>

            {/* Work & Leave Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-[var(--border)] bg-white px-5 py-4 sm:px-7 text-xs">
              <div>
                <p className="text-[var(--text-muted)]">Eligible days</p>
                <p className="font-semibold text-[var(--text-primary)] tnum">
                  {stmt.eligibleDays} of {stmt.periodCalendarDays}
                </p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Approved work / OT</p>
                <p className="font-semibold text-[var(--text-primary)] tnum">
                  {stmt.regularMinutesTotal > 0 ? fmtMinutes(stmt.regularMinutesTotal) : "Monthly"}
                  {stmt.approvedOvertimeMinutesTotal > 0
                    ? ` + ${fmtMinutes(stmt.approvedOvertimeMinutesTotal)} OT`
                    : ""}
                </p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Paid leave</p>
                <p className="font-semibold text-[var(--text-primary)] tnum">
                  {fmtDays(stmt.paidLeaveHundredths)}
                </p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Unpaid leave</p>
                <p className="font-semibold text-[var(--text-primary)] tnum">
                  {fmtDays(stmt.unpaidLeaveHundredths)}
                </p>
              </div>
            </div>

            {/* Line-by-line calculation breakdown */}
            <div className="divide-y divide-[var(--border)]">
              {stmt.lines.map((line) => {
                const neg = BigInt(line.amountMinor) < 0n;
                return (
                  <div
                    key={line.key}
                    className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 sm:px-7"
                  >
                    <div className="min-w-0 space-y-0.5">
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
                            ? "Advance info"
                            : line.category === "EARNED"
                              ? "Earned"
                              : line.category === "PAYMENT"
                                ? "Payment"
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

            {/* Recorded external payments */}
            {stmt.payments.length > 0 && (
              <div className="border-t border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-4 sm:px-7 space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Payments recorded against this period
                </h2>
                <ul className="divide-y divide-[var(--border)] text-xs">
                  {stmt.payments.map((p) => (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <div>
                        <p className="font-semibold text-[var(--text-primary)]">
                          {p.description}
                        </p>
                        <p className="text-[var(--text-muted)] font-mono">
                          {p.effectiveDate}
                          {p.reference ? ` · Ref: ${p.reference}` : ""}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[var(--ok-text)] tnum">
                        {fmt(p.amountMinor, stmt.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Approval & Trace footer */}
            <footer className="border-t border-[var(--border)] px-5 py-4 sm:px-7 text-[11.5px] text-[var(--text-muted)] space-y-2">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <span>Approved by: {stmt.approvedByName ?? "—"}</span>
                <span>Closed by: {stmt.closedByName ?? "—"}</span>
                <span>Rounding: {stmt.roundingRule}</span>
                <span>Closed at: {stmt.closedAt.slice(0, 19).replace("T", " ")} UTC</span>
              </div>
              <details className="pt-1">
                <summary className="cursor-pointer font-semibold text-[var(--text-secondary)]">
                  Calculation input trace (audit IDs)
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-[8px] bg-[var(--surface-subtle)] p-3 font-mono text-[10.5px] text-[var(--text-secondary)]">
                  {JSON.stringify(
                    {
                      statementId: stmt.id,
                      revisionId: stmt.revisionId,
                      ratesUsed: stmt.ratesUsed,
                      inputsTrace: stmt.inputsTrace,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </footer>
          </section>
        </div>
      )}
    </AppShell>
  );
}
