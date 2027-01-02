/**
 * Phase 9 pure deterministic payroll calculation engine.
 *
 * Uses integer minor units (`bigint`) exclusively with explicit `RoundingRule`
 * via `divideAndRound` from `src/modules/shared/money.ts`. Zero floating-point
 * currency arithmetic is permitted anywhere in this module.
 */

import { divideAndRound, formatMinorUnits } from "../shared/money";
import type { RoundingRule } from "../shared/vocabulary";

export type PayRateType = "MONTHLY" | "HOURLY";
export type ProrationMethod = "CALENDAR_DAYS" | "WORKING_DAYS" | "FIXED_30_DAYS";
export type FinancialEntryClass = "WAGE" | "ADJUSTMENT" | "PAYMENT";
export type FinancialEntryType =
  | "REGULAR_EARNINGS"
  | "OVERTIME_EARNINGS"
  | "UNPAID_LEAVE_DEDUCTION"
  | "ALLOWANCE"
  | "INCENTIVE"
  | "DEDUCTION"
  | "ADVANCE_DISBURSED"
  | "ADVANCE_REPAYMENT"
  | "REIMBURSEMENT"
  | "PARTIAL_PAYMENT"
  | "SALARY_SETTLEMENT";

export interface PayRateInput {
  id: string;
  rateType: PayRateType;
  amountMinor: bigint;
  currency: string;
  overtimeMultiplierBps: number; // 15000 = 1.50x
  standardDailyMinutes: number; // default 480 (8h)
  prorationMethod: ProrationMethod;
  roundingRule: RoundingRule;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null; // YYYY-MM-DD | null
}

export interface AttendancePayInput {
  workDate: string; // YYYY-MM-DD
  status: "OPEN" | "FINAL" | "INCOMPLETE" | "NEEDS_REVIEW";
  isIncomplete: boolean;
  payableRegularMinutes: number;
  payableOvertimeMinutes: number;
  sourceId: string;
}

export interface UnpaidLeaveDayInput {
  date: string; // YYYY-MM-DD
  fractionHundredths: number; // 100 = 1.0 day, 50 = 0.5 day
  leaveRequestId: string;
  leaveTypeName: string;
}

export interface FinancialLedgerInput {
  id: string;
  entryClass: FinancialEntryClass;
  entryType: FinancialEntryType;
  amountMinor: bigint;
  currency: string;
  effectiveDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  description: string;
  reference: string | null;
}

export interface PayPreviewLine {
  key: string;
  category: "EARNED" | "ADJUSTMENT" | "ADVANCE_INFO" | "PAYMENT";
  entryType: FinancialEntryType;
  label: string;
  /** Signed amount in minor units (+ owed to employee, - reduces dues). */
  amountMinor: bigint;
  currency: string;
  formula: string;
  explanation: string;
  sourceIds: string[];
  roundingRule: RoundingRule | null;
}

export interface PayPreviewResult {
  employeeId: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  periodCalendarDays: number;
  eligibleDays: number;
  regularMinutesTotal: number;
  approvedOvertimeMinutesTotal: number;
  unpaidLeaveHundredths: number;
  lines: PayPreviewLine[];
  totals: {
    /** Regular pay + approved overtime − unpaid leave deduction. */
    earnedMinor: bigint;
    /** Allowances + incentives + reimbursements − deductions − advance repayments. */
    adjustmentsNetMinor: bigint;
    additionsMinor: bigint;
    deductionsMinor: bigint;
    advanceRepaymentsMinor: bigint;
    advancesDisbursedInPeriodMinor: bigint;
    /** Cumulative advances disbursed − cumulative advance repayments across all time. */
    advanceOutstandingMinor: bigint;
    /** Total earned + adjustmentsNet (before actual cash payments). */
    netPayableMinor: bigint;
    /** Actual partial payments / settlements paid for this period. */
    paymentsMinor: bigint;
    /** Remaining dues owed = netPayableMinor - paymentsMinor. */
    remainingDuesMinor: bigint;
  };
}

const MS_PER_DAY = 86_400_000;

function parseDateUtc(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function enumerateDates(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cur = parseDateUtc(startIso).getTime();
  const end = parseDateUtc(endIso).getTime();
  while (cur <= end) {
    out.push(toIso(new Date(cur)));
    cur += MS_PER_DAY;
  }
  return out;
}

function isWeekday(iso: string): boolean {
  const day = parseDateUtc(iso).getUTCDay();
  return day !== 0 && day !== 6;
}

function maxIso(a: string, b: string): string {
  return a >= b ? a : b;
}

function minIso(a: string, b: string): string {
  return a <= b ? a : b;
}

export function dateRangesOverlap(
  aFrom: string,
  aTo: string | null,
  bFrom: string,
  bTo: string | null,
): boolean {
  const aEnd = aTo ?? "9999-12-31";
  const bEnd = bTo ?? "9999-12-31";
  return aFrom <= bEnd && bFrom <= aEnd;
}

function findRateForDate(
  rates: PayRateInput[],
  dateIso: string,
): PayRateInput | null {
  for (const r of rates) {
    const end = r.effectiveTo ?? "9999-12-31";
    if (dateIso >= r.effectiveFrom && dateIso <= end) {
      return r;
    }
  }
  return null;
}

function countDenominatorDays(
  periodDates: string[],
  method: ProrationMethod,
): number {
  if (method === "FIXED_30_DAYS") return 30;
  if (method === "WORKING_DAYS") return Math.max(1, periodDates.filter(isWeekday).length);
  return Math.max(1, periodDates.length);
}

function countEligibleDays(
  dates: string[],
  method: ProrationMethod,
): number {
  if (method === "WORKING_DAYS") return dates.filter(isWeekday).length;
  return dates.length;
}

function formatMultiplier(bps: number): string {
  const whole = Math.floor(bps / 10000);
  const rem = Math.floor((bps % 10000) / 100);
  return `${whole}.${String(rem).padStart(2, "0")}x`;
}

function fmtMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Pure, deterministic pay preview calculator for a single employee and period.
 * Re-running with identical inputs always produces identical lines and totals.
 */
export function calculateEmployeePayPreview(params: {
  employeeId: string;
  currency: string;
  periodStart: string;
  periodEnd: string;
  joinDate: string;
  exitDate: string | null;
  rates: PayRateInput[];
  attendanceRecords: AttendancePayInput[];
  unpaidLeaveDays: UnpaidLeaveDayInput[];
  /** Entries scoped to this period (periodStart..periodEnd or effectiveDate within period). */
  periodLedgerEntries: FinancialLedgerInput[];
  /** All historical advance entries to compute exact cumulative advance balance. */
  allAdvanceEntries: FinancialLedgerInput[];
}): PayPreviewResult {
  const sortedRates = [...params.rates].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
  const periodDates = enumerateDates(params.periodStart, params.periodEnd);
  const activeStart = maxIso(params.periodStart, params.joinDate);
  const activeEnd = params.exitDate
    ? minIso(params.periodEnd, params.exitDate)
    : params.periodEnd;

  const eligibleDates =
    activeStart <= activeEnd ? enumerateDates(activeStart, activeEnd) : [];

  const lines: PayPreviewLine[] = [];
  let earnedMinor = 0n;
  let regularMinutesTotal = 0;
  let approvedOvertimeMinutesTotal = 0;
  let unpaidLeaveHundredths = 0;

  // Group contiguous eligible dates by their active rate ID so mid-month rate changes split cleanly.
  const segments: Array<{ rate: PayRateInput; dates: string[] }> = [];
  for (const d of eligibleDates) {
    const rate = findRateForDate(sortedRates, d);
    if (!rate) continue;
    const last = segments[segments.length - 1];
    if (last && last.rate.id === rate.id) {
      last.dates.push(d);
    } else {
      segments.push({ rate, dates: [d] });
    }
  }

  // Track approved attendance records strictly by date (incomplete/unapproved contribute 0!).
  const approvedAttendance = params.attendanceRecords.filter(
    (rec) => !rec.isIncomplete && rec.status === "FINAL",
  );

  // 1. REGULAR EARNINGS (per rate segment)
  for (const seg of segments) {
    const { rate, dates } = seg;
    const segStart = dates[0]!;
    const segEnd = dates[dates.length - 1]!;
    const currency = rate.currency || params.currency;

    if (rate.rateType === "MONTHLY") {
      const denomDays = countDenominatorDays(periodDates, rate.prorationMethod);
      const segDays = countEligibleDays(dates, rate.prorationMethod);
      const effectiveSegDays =
        rate.prorationMethod === "FIXED_30_DAYS" &&
        eligibleDates.length === periodDates.length &&
        segments.length === 1
          ? 30
          : segDays;

      const amount = divideAndRound(
        rate.amountMinor * BigInt(effectiveSegDays),
        BigInt(denomDays),
        rate.roundingRule,
      );
      earnedMinor += amount;

      const proratedNote =
        effectiveSegDays < denomDays
          ? `Prorated for ${segStart} to ${segEnd} (${effectiveSegDays} of ${denomDays} ${rate.prorationMethod === "WORKING_DAYS" ? "working" : "calendar"} days)`
          : `Full period (${effectiveSegDays}/${denomDays} days)`;

      lines.push({
        key: `regular:${rate.id}:${segStart}:${segEnd}`,
        category: "EARNED",
        entryType: "REGULAR_EARNINGS",
        label: `Monthly salary (${segStart} to ${segEnd})`,
        amountMinor: amount,
        currency,
        formula: `${formatMinorUnits({ amountMinor: rate.amountMinor, currency })} × ${effectiveSegDays} / ${denomDays} days`,
        explanation: `${proratedNote}; rounded ${rate.roundingRule}.`,
        sourceIds: [rate.id],
        roundingRule: rate.roundingRule,
      });
    } else {
      // HOURLY — paid strictly on approved Phase 6 payableRegularMinutes inside this rate window.
      const segAtt = approvedAttendance.filter(
        (r) => r.workDate >= segStart && r.workDate <= segEnd,
      );
      const regMins = segAtt.reduce((s, r) => s + Math.max(0, r.payableRegularMinutes), 0);
      regularMinutesTotal += regMins;

      if (regMins > 0) {
        const amount = divideAndRound(
          rate.amountMinor * BigInt(regMins),
          60n,
          rate.roundingRule,
        );
        earnedMinor += amount;

        lines.push({
          key: `regular:${rate.id}:${segStart}:${segEnd}`,
          category: "EARNED",
          entryType: "REGULAR_EARNINGS",
          label: `Hourly regular pay (${segStart} to ${segEnd})`,
          amountMinor: amount,
          currency,
          formula: `${formatMinorUnits({ amountMinor: rate.amountMinor, currency })}/hr × ${regMins} min / 60`,
          explanation: `${fmtMinutes(regMins)} approved regular hours across ${segAtt.length} finalized shift(s); rounded ${rate.roundingRule}.`,
          sourceIds: [rate.id, ...segAtt.map((a) => a.sourceId)],
          roundingRule: rate.roundingRule,
        });
      }
    }
  }

  // 2. APPROVED OVERTIME (strictly Phase 6 payableOvertimeMinutes — NEVER candidate OT!)
  const otGroups = new Map<
    string,
    { rate: PayRateInput; minutes: number; sourceIds: string[] }
  >();
  for (const rec of approvedAttendance) {
    if (rec.payableOvertimeMinutes <= 0) continue;
    if (rec.workDate < activeStart || rec.workDate > activeEnd) continue;
    const rate = findRateForDate(sortedRates, rec.workDate);
    if (!rate) continue;
    approvedOvertimeMinutesTotal += rec.payableOvertimeMinutes;
    const existing = otGroups.get(rate.id);
    if (existing) {
      existing.minutes += rec.payableOvertimeMinutes;
      existing.sourceIds.push(rec.sourceId);
    } else {
      otGroups.set(rate.id, {
        rate,
        minutes: rec.payableOvertimeMinutes,
        sourceIds: [rec.sourceId],
      });
    }
  }

  for (const { rate, minutes, sourceIds } of otGroups.values()) {
    const currency = rate.currency || params.currency;
    const denomDays = countDenominatorDays(periodDates, rate.prorationMethod);
    const hourlyMinor =
      rate.rateType === "HOURLY"
        ? rate.amountMinor
        : divideAndRound(
            rate.amountMinor * 60n,
            BigInt(denomDays) * BigInt(rate.standardDailyMinutes),
            rate.roundingRule,
          );

    const amount = divideAndRound(
      hourlyMinor * BigInt(minutes) * BigInt(rate.overtimeMultiplierBps),
      60n * 10_000n,
      rate.roundingRule,
    );
    earnedMinor += amount;

    lines.push({
      key: `overtime:${rate.id}`,
      category: "EARNED",
      entryType: "OVERTIME_EARNINGS",
      label: `Approved overtime (${fmtMinutes(minutes)} at ${formatMultiplier(rate.overtimeMultiplierBps)})`,
      amountMinor: amount,
      currency,
      formula: `${formatMinorUnits({ amountMinor: hourlyMinor, currency })}/hr × ${minutes} min / 60 × ${formatMultiplier(rate.overtimeMultiplierBps)}`,
      explanation: `Only approved Phase 6 overtime minutes are paid (${minutes} min); rounded ${rate.roundingRule}.`,
      sourceIds: [rate.id, ...sourceIds],
      roundingRule: rate.roundingRule,
    });
  }

  // 3. UNPAID LEAVE DEDUCTION (for MONTHLY employees only; HOURLY employees simply don't earn unpaid minutes)
  const monthlyUnpaid = params.unpaidLeaveDays.filter(
    (d) => d.date >= activeStart && d.date <= activeEnd && d.fractionHundredths > 0,
  );
  for (const ul of monthlyUnpaid) {
    const rate = findRateForDate(sortedRates, ul.date);
    if (!rate || rate.rateType !== "MONTHLY") continue;
    unpaidLeaveHundredths += ul.fractionHundredths;
    const currency = rate.currency || params.currency;
    const denomDays = countDenominatorDays(periodDates, rate.prorationMethod);
    const deductionMag = divideAndRound(
      rate.amountMinor * BigInt(ul.fractionHundredths),
      BigInt(denomDays) * 100n,
      rate.roundingRule,
    );
    if (deductionMag > 0n) {
      earnedMinor -= deductionMag;
      const dayText =
        ul.fractionHundredths === 100
          ? "1 day"
          : ul.fractionHundredths === 50
            ? "0.5 day"
            : `${(ul.fractionHundredths / 100).toFixed(2)} days`;
      lines.push({
        key: `unpaid_leave:${ul.leaveRequestId}:${ul.date}`,
        category: "EARNED",
        entryType: "UNPAID_LEAVE_DEDUCTION",
        label: `Unpaid leave (${ul.date} · ${dayText})`,
        amountMinor: -deductionMag,
        currency,
        formula: `−${formatMinorUnits({ amountMinor: rate.amountMinor, currency })} × ${dayText} / ${denomDays} days`,
        explanation: `Approved unpaid leave (${ul.leaveTypeName}); rounded ${rate.roundingRule}.`,
        sourceIds: [ul.leaveRequestId, rate.id],
        roundingRule: rate.roundingRule,
      });
    }
  }

  // 4. ADJUSTMENTS & PAYMENTS FROM LEDGER (skip posted WAGE snapshots so preview never double-counts)
  let additionsMinor = 0n;
  let deductionsMinor = 0n;
  let advanceRepaymentsMinor = 0n;
  let advancesDisbursedInPeriodMinor = 0n;
  let paymentsMinor = 0n;

  for (const entry of params.periodLedgerEntries) {
    if (entry.entryClass === "WAGE") continue;

    if (entry.entryType === "ADVANCE_DISBURSED") {
      const mag = entry.amountMinor < 0n ? -entry.amountMinor : entry.amountMinor;
      advancesDisbursedInPeriodMinor += mag;
      lines.push({
        key: `ledger:${entry.id}`,
        category: "ADVANCE_INFO",
        entryType: entry.entryType,
        label: `Salary advance issued (${entry.effectiveDate})`,
        amountMinor: mag,
        currency: entry.currency,
        formula: "Tracked in advance balance (not deducted until repaid)",
        explanation: entry.reference
          ? `${entry.description} · Ref: ${entry.reference}`
          : entry.description,
        sourceIds: [entry.id],
        roundingRule: null,
      });
      continue;
    }

    if (entry.entryClass === "PAYMENT") {
      const mag = entry.amountMinor < 0n ? -entry.amountMinor : entry.amountMinor;
      paymentsMinor += mag;
      lines.push({
        key: `ledger:${entry.id}`,
        category: "PAYMENT",
        entryType: entry.entryType,
        label:
          entry.entryType === "SALARY_SETTLEMENT"
            ? `Salary settlement (${entry.effectiveDate})`
            : `Partial payment (${entry.effectiveDate})`,
        amountMinor: -mag,
        currency: entry.currency,
        formula: "Already paid out against this period's dues",
        explanation: entry.reference
          ? `${entry.description} · Ref: ${entry.reference}`
          : entry.description,
        sourceIds: [entry.id],
        roundingRule: null,
      });
      continue;
    }

    // Standard ADJUSTMENT lines affecting net payable
    if (
      entry.entryType === "ALLOWANCE" ||
      entry.entryType === "INCENTIVE" ||
      entry.entryType === "REIMBURSEMENT"
    ) {
      const mag = entry.amountMinor < 0n ? -entry.amountMinor : entry.amountMinor;
      additionsMinor += mag;
      lines.push({
        key: `ledger:${entry.id}`,
        category: "ADJUSTMENT",
        entryType: entry.entryType,
        label: entry.description,
        amountMinor: mag,
        currency: entry.currency,
        formula:
          entry.entryType === "REIMBURSEMENT"
            ? "Approved reimbursement added to dues"
            : entry.entryType === "ALLOWANCE"
              ? "Allowance added to dues"
              : "Incentive added to dues",
        explanation: entry.reference ? `Ref: ${entry.reference}` : `Effective ${entry.effectiveDate}`,
        sourceIds: [entry.id],
        roundingRule: null,
      });
    } else if (entry.entryType === "ADVANCE_REPAYMENT") {
      const mag = entry.amountMinor < 0n ? -entry.amountMinor : entry.amountMinor;
      advanceRepaymentsMinor += mag;
      lines.push({
        key: `ledger:${entry.id}`,
        category: "ADJUSTMENT",
        entryType: entry.entryType,
        label: entry.description,
        amountMinor: -mag,
        currency: entry.currency,
        formula: "Advance repayment deducted from dues (lowers advance balance)",
        explanation: entry.reference ? `Ref: ${entry.reference}` : `Effective ${entry.effectiveDate}`,
        sourceIds: [entry.id],
        roundingRule: null,
      });
    } else {
      // DEDUCTION
      const mag = entry.amountMinor < 0n ? -entry.amountMinor : entry.amountMinor;
      deductionsMinor += mag;
      lines.push({
        key: `ledger:${entry.id}`,
        category: "ADJUSTMENT",
        entryType: entry.entryType,
        label: entry.description,
        amountMinor: -mag,
        currency: entry.currency,
        formula: "One-time deduction subtracted from dues",
        explanation: entry.reference ? `Ref: ${entry.reference}` : `Effective ${entry.effectiveDate}`,
        sourceIds: [entry.id],
        roundingRule: null,
      });
    }
  }

  // Cumulative advance outstanding across all time
  let totalAdvGiven = 0n;
  let totalAdvRepaid = 0n;
  for (const a of params.allAdvanceEntries) {
    const mag = a.amountMinor < 0n ? -a.amountMinor : a.amountMinor;
    if (a.entryType === "ADVANCE_DISBURSED") totalAdvGiven += mag;
    if (a.entryType === "ADVANCE_REPAYMENT") totalAdvRepaid += mag;
  }
  const advanceOutstandingMinor =
    totalAdvGiven > totalAdvRepaid ? totalAdvGiven - totalAdvRepaid : 0n;

  const adjustmentsNetMinor =
    additionsMinor - deductionsMinor - advanceRepaymentsMinor;
  const netPayableMinor = earnedMinor + adjustmentsNetMinor;
  const remainingDuesMinor = netPayableMinor - paymentsMinor;

  return {
    employeeId: params.employeeId,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    currency: sortedRates[0]?.currency ?? params.currency,
    periodCalendarDays: periodDates.length,
    eligibleDays: eligibleDates.length,
    regularMinutesTotal,
    approvedOvertimeMinutesTotal,
    unpaidLeaveHundredths,
    lines,
    totals: {
      earnedMinor,
      adjustmentsNetMinor,
      additionsMinor,
      deductionsMinor,
      advanceRepaymentsMinor,
      advancesDisbursedInPeriodMinor,
      advanceOutstandingMinor,
      netPayableMinor,
      paymentsMinor,
      remainingDuesMinor,
    },
  };
}
