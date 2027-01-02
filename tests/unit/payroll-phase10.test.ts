import { describe, expect, it } from "vitest";
import { safeExcelText } from "../../src/modules/payroll/export-xlsx";
import { calculateEmployeePayPreview } from "../../src/modules/payroll/calculator";

describe("Phase 10 unit: Excel safety and independent manual reconciliation", () => {
  it("neutralizes spreadsheet formula injection in untrusted text cells", () => {
    expect(safeExcelText("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(safeExcelText("+1234")).toBe("'+1234");
    expect(safeExcelText("-500")).toBe("'-500");
    expect(safeExcelText("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(safeExcelText("\tinjected")).toBe("'\tinjected");
    expect(safeExcelText("Ananya Nair")).toBe("Ananya Nair");
    expect(safeExcelText(null)).toBe("");
  });

  it("matches an independently hand-reconciled January 2027 (31-day) payroll calculation to the exact paisa", () => {
    // Independent manual math:
    // Rate 1 (Jan 1..15, 15/31): 31,000 * 15 / 31 = 15,000.00
    // Rate 2 (Jan 16..31, 16/31): 37,200 * 16 / 31 = 19,200.00
    // Approved OT (Jan 1, 90 min @ 1.50x on Rate 1 hourly 31,000/31/8 = 125/hr): 125 * 1.5 * 1.5 = 281.25
    // Unpaid leave (Jan 10, 1 day on Rate 1): -31,000 / 31 = -1,000.00
    // Earned = 15,000 + 19,200 + 281.25 - 1,000 = 33,481.25 (3,348,125 paise)
    // Reimbursement = +1,250.00
    // Advance disbursed = 5,000.00 (tracked separately, NOT deducted twice)
    // Advance repayment = -2,000.00 (reduces dues AND advance balance to 3,000.00)
    // Adjustments net = +1,250 - 2,000 = -750.00 (-75,000 paise)
    // Net Payable = 33,481.25 - 750.00 = 32,731.25 (3,273,125 paise)
    // Partial payment = 15,000.00 (1,500,000 paise)
    // Remaining balance = 32,731.25 - 15,000.00 = 17,731.25 (1,773,125 paise)
    const res = calculateEmployeePayPreview({
      employeeId: "emp-manual",
      currency: "INR",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      joinDate: "2026-01-01",
      exitDate: null,
      rates: [
        {
          id: "r1",
          rateType: "MONTHLY",
          amountMinor: 3_100_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2026-01-01",
          effectiveTo: "2027-01-15",
        },
        {
          id: "r2",
          rateType: "MONTHLY",
          amountMinor: 3_720_000n,
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: "2027-01-16",
          effectiveTo: null,
        },
      ],
      attendanceRecords: [
        {
          workDate: "2027-01-01",
          status: "FINAL",
          isIncomplete: false,
          payableRegularMinutes: 480,
          payableOvertimeMinutes: 90,
          sourceId: "att-1",
        },
      ],
      unpaidLeaveDays: [
        {
          date: "2027-01-10",
          fractionHundredths: 100,
          leaveRequestId: "lwp-1",
          leaveTypeName: "Unpaid Leave",
        },
      ],
      periodLedgerEntries: [
        {
          id: "e-reimb",
          entryClass: "ADJUSTMENT",
          entryType: "REIMBURSEMENT",
          amountMinor: 125_000n,
          currency: "INR",
          effectiveDate: "2027-01-12",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Travel receipt",
          reference: "EXP-1",
        },
        {
          id: "e-adv",
          entryClass: "ADJUSTMENT",
          entryType: "ADVANCE_DISBURSED",
          amountMinor: 500_000n,
          currency: "INR",
          effectiveDate: "2027-01-05",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Salary advance",
          reference: "ADV-1",
        },
        {
          id: "e-rep",
          entryClass: "ADJUSTMENT",
          entryType: "ADVANCE_REPAYMENT",
          amountMinor: -200_000n,
          currency: "INR",
          effectiveDate: "2027-01-25",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Repayment 1",
          reference: "ADV-1",
        },
        {
          id: "e-pay",
          entryClass: "PAYMENT",
          entryType: "PARTIAL_PAYMENT",
          amountMinor: -1_500_000n,
          currency: "INR",
          effectiveDate: "2027-01-20",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Partial transfer",
          reference: "UTR-1",
        },
      ],
      allAdvanceEntries: [
        {
          id: "e-adv",
          entryClass: "ADJUSTMENT",
          entryType: "ADVANCE_DISBURSED",
          amountMinor: 500_000n,
          currency: "INR",
          effectiveDate: "2027-01-05",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Salary advance",
          reference: "ADV-1",
        },
        {
          id: "e-rep",
          entryClass: "ADJUSTMENT",
          entryType: "ADVANCE_REPAYMENT",
          amountMinor: -200_000n,
          currency: "INR",
          effectiveDate: "2027-01-25",
          periodStart: "2027-01-01",
          periodEnd: "2027-01-31",
          description: "Repayment 1",
          reference: "ADV-1",
        },
      ],
    });

    expect(res.totals.earnedMinor).toBe(3_348_125n);
    expect(res.totals.adjustmentsNetMinor).toBe(-75_000n);
    expect(res.totals.netPayableMinor).toBe(3_273_125n);
    expect(res.totals.paymentsMinor).toBe(1_500_000n);
    expect(res.totals.remainingDuesMinor).toBe(1_773_125n);
    expect(res.totals.advanceOutstandingMinor).toBe(300_000n);
  });
});
