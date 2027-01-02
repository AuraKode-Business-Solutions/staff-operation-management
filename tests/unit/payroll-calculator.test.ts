import { describe, expect, it } from "vitest";
import {
  calculateEmployeePayPreview,
  dateRangesOverlap,
} from "../../src/modules/payroll/calculator";

describe("Phase 9 payroll calculator (exact integer minor-unit math)", () => {
  it("prorates a mid-month monthly hire cleanly and deducts unpaid leave", () => {
    // April 2026 has 30 calendar days. Joined 2026-04-16 -> 15 eligible days (16..30).
    // Monthly salary INR 30,000.00 (3,000,000 paise).
    // Prorated = 3,000,000 * 15 / 30 = 1,500,000 paise (INR 15,000.00).
    // 0.5 day unpaid leave = 3,000,000 * 50 / (30 * 100) = 50,000 paise (INR 500.00).
    // Expected Earned = 1,450,000 paise (INR 14,500.00).
    const res = calculateEmployeePayPreview({
      employeeId: "emp-hire",
      currency: "INR",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      joinDate: "2026-04-16",
      exitDate: null,
      rates: [
        {
          id: "rate-1",
          rateType: "MONTHLY",
          amountMinor: 3_000_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2026-04-01",
          effectiveTo: null,
        },
      ],
      attendanceRecords: [],
      unpaidLeaveDays: [
        {
          date: "2026-04-20",
          fractionHundredths: 50,
          leaveRequestId: "lr-1",
          leaveTypeName: "Unpaid Leave",
        },
      ],
      periodLedgerEntries: [],
      allAdvanceEntries: [],
    });

    expect(res.eligibleDays).toBe(15);
    expect(res.totals.earnedMinor).toBe(1_450_000n);
    expect(res.totals.remainingDuesMinor).toBe(1_450_000n);
  });

  it("splits a mid-month monthly rate change into exact segments", () => {
    // April 2026 (30 days):
    // Apr 1..15 (15 days) @ INR 30,000.00 -> 1,500,000 paise (INR 15,000.00)
    // Apr 16..30 (15 days) @ INR 36,000.00 -> 1,800,000 paise (INR 18,000.00)
    // Total Earned = INR 33,000.00 (3,300,000 paise).
    const res = calculateEmployeePayPreview({
      employeeId: "emp-change",
      currency: "INR",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      joinDate: "2026-01-01",
      exitDate: null,
      rates: [
        {
          id: "r-old",
          rateType: "MONTHLY",
          amountMinor: 3_000_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2026-01-01",
          effectiveTo: "2026-04-15",
        },
        {
          id: "r-new",
          rateType: "MONTHLY",
          amountMinor: 3_600_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2026-04-16",
          effectiveTo: null,
        },
      ],
      attendanceRecords: [],
      unpaidLeaveDays: [],
      periodLedgerEntries: [],
      allAdvanceEntries: [],
    });

    expect(res.lines).toHaveLength(2);
    expect(res.lines[0]!.amountMinor).toBe(1_500_000n);
    expect(res.lines[1]!.amountMinor).toBe(1_800_000n);
    expect(res.totals.earnedMinor).toBe(3_300_000n);
  });

  it("pays hourly employees strictly on FINAL approved hours and overtime, ignoring incomplete days", () => {
    // Hourly INR 200.00 (20,000 paise/hr), OT 1.50x = INR 300.00/hr (30,000 paise/hr).
    // Day 1 FINAL: 480 reg min (8h -> INR 1,600.00), 90 approved OT min (1.5h -> INR 450.00)
    // Day 2 INCOMPLETE: 480 reg min -> IGNORED (0!)
    // Day 3 NEEDS_REVIEW: 300 reg min -> IGNORED (0!)
    // Expected Earned = 160,000 + 45,000 = 205,000 paise (INR 2,050.00).
    const res = calculateEmployeePayPreview({
      employeeId: "emp-hourly",
      currency: "INR",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      joinDate: "2026-01-01",
      exitDate: null,
      rates: [
        {
          id: "r-hr",
          rateType: "HOURLY",
          amountMinor: 20_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2026-01-01",
          effectiveTo: null,
        },
      ],
      attendanceRecords: [
        {
          workDate: "2026-04-01",
          status: "FINAL",
          isIncomplete: false,
          payableRegularMinutes: 480,
          payableOvertimeMinutes: 90,
          sourceId: "att-1",
        },
        {
          workDate: "2026-04-02",
          status: "INCOMPLETE",
          isIncomplete: true,
          payableRegularMinutes: 480,
          payableOvertimeMinutes: 60,
          sourceId: "att-2",
        },
        {
          workDate: "2026-04-03",
          status: "NEEDS_REVIEW",
          isIncomplete: false,
          payableRegularMinutes: 300,
          payableOvertimeMinutes: 0,
          sourceId: "att-3",
        },
      ],
      unpaidLeaveDays: [],
      periodLedgerEntries: [],
      allAdvanceEntries: [],
    });

    expect(res.regularMinutesTotal).toBe(480);
    expect(res.approvedOvertimeMinutesTotal).toBe(90);
    expect(res.totals.earnedMinor).toBe(205_000n);
  });

  it("separates earned, adjustments, advance balance, partial payment, and remaining dues deterministically", () => {
    // Monthly INR 30,000.00 (3,000,000) full 30-day month
    // + Allowance INR 2,000.00 (+200,000)
    // + Incentive INR 1,500.00 (+150,000)
    // + Reimbursement INR 800.00 (+80,000)
    // - One-time deduction INR 300.00 (-30,000)
    // Advance disbursed INR 5,000.00 (500,000 -> tracked in advance balance, NOT subtracted twice!)
    // - Advance repayment INR 2,000.00 (-200,000 -> lowers dues AND advance balance to INR 3,000.00!)
    // Net Payable = 3,000,000 + (200,000 + 150,000 + 80,000 - 30,000 - 200,000) = 3,200,000 (INR 32,000.00)
    // - Partial payment INR 15,000.00 (-1,500,000)
    // Remaining Dues = 1,700,000 (INR 17,000.00)!
    const input = {
      employeeId: "emp-full",
      currency: "INR",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      joinDate: "2026-01-01",
      exitDate: null,
      rates: [
        {
          id: "r-1",
          rateType: "MONTHLY" as const,
          amountMinor: 3_000_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS" as const,
          roundingRule: "HALF_UP" as const,
          effectiveFrom: "2026-01-01",
          effectiveTo: null,
        },
      ],
      attendanceRecords: [],
      unpaidLeaveDays: [],
      periodLedgerEntries: [
        {
          id: "l-1",
          entryClass: "ADJUSTMENT" as const,
          entryType: "ALLOWANCE" as const,
          amountMinor: 200_000n,
          currency: "INR",
          effectiveDate: "2026-04-10",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Shift allowance",
          reference: null,
        },
        {
          id: "l-2",
          entryClass: "ADJUSTMENT" as const,
          entryType: "INCENTIVE" as const,
          amountMinor: 150_000n,
          currency: "INR",
          effectiveDate: "2026-04-15",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Sales target bonus",
          reference: null,
        },
        {
          id: "l-3",
          entryClass: "ADJUSTMENT" as const,
          entryType: "REIMBURSEMENT" as const,
          amountMinor: 80_000n,
          currency: "INR",
          effectiveDate: "2026-04-18",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Client travel",
          reference: "EXP-12",
        },
        {
          id: "l-4",
          entryClass: "ADJUSTMENT" as const,
          entryType: "DEDUCTION" as const,
          amountMinor: -30_000n,
          currency: "INR",
          effectiveDate: "2026-04-20",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Uniform replacement",
          reference: null,
        },
        {
          id: "l-5",
          entryClass: "ADJUSTMENT" as const,
          entryType: "ADVANCE_DISBURSED" as const,
          amountMinor: 500_000n,
          currency: "INR",
          effectiveDate: "2026-04-05",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Mid-month salary advance",
          reference: "ADV-01",
        },
        {
          id: "l-6",
          entryClass: "ADJUSTMENT" as const,
          entryType: "ADVANCE_REPAYMENT" as const,
          amountMinor: -200_000n,
          currency: "INR",
          effectiveDate: "2026-04-25",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Advance installment 1",
          reference: "ADV-01",
        },
        {
          id: "l-7",
          entryClass: "PAYMENT" as const,
          entryType: "PARTIAL_PAYMENT" as const,
          amountMinor: -1_500_000n,
          currency: "INR",
          effectiveDate: "2026-04-26",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Partial bank transfer",
          reference: "UTR-001",
        },
      ],
      allAdvanceEntries: [
        {
          id: "l-5",
          entryClass: "ADJUSTMENT" as const,
          entryType: "ADVANCE_DISBURSED" as const,
          amountMinor: 500_000n,
          currency: "INR",
          effectiveDate: "2026-04-05",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Mid-month salary advance",
          reference: "ADV-01",
        },
        {
          id: "l-6",
          entryClass: "ADJUSTMENT" as const,
          entryType: "ADVANCE_REPAYMENT" as const,
          amountMinor: -200_000n,
          currency: "INR",
          effectiveDate: "2026-04-25",
          periodStart: "2026-04-01",
          periodEnd: "2026-04-30",
          description: "Advance installment 1",
          reference: "ADV-01",
        },
      ],
    };

    const run1 = calculateEmployeePayPreview(input);
    const run2 = calculateEmployeePayPreview(input);

    expect(run1.totals.earnedMinor).toBe(3_000_000n);
    expect(run1.totals.additionsMinor).toBe(430_000n);
    expect(run1.totals.deductionsMinor).toBe(30_000n);
    expect(run1.totals.advanceRepaymentsMinor).toBe(200_000n);
    expect(run1.totals.adjustmentsNetMinor).toBe(200_000n);
    expect(run1.totals.advanceOutstandingMinor).toBe(300_000n);
    expect(run1.totals.netPayableMinor).toBe(3_200_000n);
    expect(run1.totals.paymentsMinor).toBe(1_500_000n);
    expect(run1.totals.remainingDuesMinor).toBe(1_700_000n);

    // Repeatability check: identical inputs -> identical output
    expect(run2).toEqual(run1);
  });

  it("detects overlapping effective-dated pay rate windows", () => {
    expect(dateRangesOverlap("2026-01-01", null, "2026-04-01", null)).toBe(true);
    expect(dateRangesOverlap("2026-01-01", "2026-04-15", "2026-04-16", null)).toBe(false);
    expect(dateRangesOverlap("2026-01-01", "2026-04-15", "2026-04-15", null)).toBe(true);
  });
});
