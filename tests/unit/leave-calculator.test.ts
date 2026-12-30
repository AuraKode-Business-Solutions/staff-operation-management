import { describe, expect, it } from "vitest";
import { calculateDailyAttendance } from "@/modules/attendance/calculator";
import {
  computeLeaveRequestPreview,
  formatLeaveDays,
  summarizeLeaveBalance,
} from "@/modules/leave/calculator";
import { localDateTimeToUtc } from "@/modules/rosters/time";

const TZ = "Asia/Kolkata";

describe("Phase 7 unit: leave calculator & partial-shift attendance hook", () => {
  it("formats fixed-precision hundredths into plain-language labels", () => {
    expect(formatLeaveDays(0)).toBe("0 days");
    expect(formatLeaveDays(50)).toBe("0.5 day");
    expect(formatLeaveDays(100)).toBe("1 day");
    expect(formatLeaveDays(150)).toBe("1.5 days");
    expect(formatLeaveDays(1150)).toBe("11.5 days");
    expect(formatLeaveDays(-100)).toBe("-1 day");
  });

  it("skips weekly offs and branch holidays when computing counted leave dates", () => {
    const res = computeLeaveRequestPreview({
      startDate: "2026-12-28",
      endDate: "2026-12-31",
      halfDaySession: "FULL_DAY",
      allowHalfDay: true,
      weeklyOffDates: new Set(["2026-12-29"]),
      holidaysByDate: new Map([["2026-12-30", "Founder's Day"]]),
      existingRequests: [],
      availableHundredths: 1000,
      pendingHundredths: 0,
      isPaid: true,
    });

    expect(res.valid).toBe(true);
    expect(res.countedDates.map((d) => d.date)).toEqual([
      "2026-12-28",
      "2026-12-31",
    ]);
    expect(res.skippedDates).toHaveLength(2);
    expect(res.totalHundredths).toBe(200);
    expect(res.projectedRemainingHundredths).toBe(800);
  });

  it("rejects multi-day half-day requests and overlapping same-half requests, but allows complementary halves", () => {
    const multiDayHalf = computeLeaveRequestPreview({
      startDate: "2026-12-28",
      endDate: "2026-12-29",
      halfDaySession: "FIRST_HALF",
      allowHalfDay: true,
      weeklyOffDates: new Set(),
      holidaysByDate: new Map(),
      existingRequests: [],
      availableHundredths: 500,
      pendingHundredths: 0,
      isPaid: true,
    });
    expect(multiDayHalf.valid).toBe(false);

    const sameHalfOverlap = computeLeaveRequestPreview({
      startDate: "2026-12-28",
      endDate: "2026-12-28",
      halfDaySession: "SECOND_HALF",
      allowHalfDay: true,
      weeklyOffDates: new Set(),
      holidaysByDate: new Map(),
      existingRequests: [
        {
          id: "req-1",
          status: "APPROVED",
          halfDaySession: "SECOND_HALF",
          countedDates: [{ date: "2026-12-28", halfDaySession: "SECOND_HALF" }],
        },
      ],
      availableHundredths: 500,
      pendingHundredths: 0,
      isPaid: true,
    });
    expect(sameHalfOverlap.valid).toBe(false);
    expect(sameHalfOverlap.overlappingRequestIds).toEqual(["req-1"]);

    const complementary = computeLeaveRequestPreview({
      startDate: "2026-12-28",
      endDate: "2026-12-28",
      halfDaySession: "FIRST_HALF",
      allowHalfDay: true,
      weeklyOffDates: new Set(),
      holidaysByDate: new Map(),
      existingRequests: [
        {
          id: "req-1",
          status: "APPROVED",
          halfDaySession: "SECOND_HALF",
          countedDates: [{ date: "2026-12-28", halfDaySession: "SECOND_HALF" }],
        },
      ],
      availableHundredths: 500,
      pendingHundredths: 0,
      isPaid: true,
    });
    expect(complementary.valid).toBe(true);
    expect(complementary.totalHundredths).toBe(50);
  });

  it("summarizes ledger balance accurately with reversals", () => {
    const sum = summarizeLeaveBalance(
      "cl",
      [
        { entryType: "OPENING", deltaHundredths: 1200 },
        { entryType: "ACCRUAL", deltaHundredths: 100 },
        { entryType: "LEAVE_APPROVED", deltaHundredths: -100 },
        { entryType: "LEAVE_APPROVED", deltaHundredths: -50 },
        { entryType: "REVERSAL", deltaHundredths: 100 },
      ],
      50,
    );
    expect(sum.grantedHundredths).toBe(1300);
    expect(sum.usedHundredths).toBe(50);
    expect(sum.pendingHundredths).toBe(50);
    expect(sum.availableHundredths).toBe(1250);
  });

  it("reconciles half-day approved leave with a worked partial shift without false flags or inflated worked/OT minutes", () => {
    // 09:00–17:00 shift, worked 09:00–13:00 (240m), approved SECOND_HALF Casual Leave (Paid)
    const result = calculateDailyAttendance({
      workDate: "2026-12-29",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2026-12-29", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2026-12-29", "13:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2026-12-29", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2026-12-29", "17:00", TZ),
      breakEvents: [],
      adjustments: [],
      policy: {
        breakHandlingMode: "FIXED_DEDUCTION",
        fixedBreakMinutes: 60,
        gracePeriodMinutes: 10,
        earlyGraceMinutes: 10,
        minimumFullDayMinutes: 480,
        overtimeThresholdMinutes: 480,
      },
      hasPendingReview: false,
      approvedLeave: {
        leaveRequestId: "lr-1",
        leaveTypeName: "Casual Leave (Paid)",
        isPaid: true,
        halfDaySession: "SECOND_HALF",
      },
    });

    expect(result.status).toBe("FINAL");
    expect(result.isLate).toBe(false);
    expect(result.isEarlyDeparture).toBe(false);
    expect(result.isMinimumHoursShort).toBe(false);
    expect(result.presenceMinutes).toBe(240);
    expect(result.deductedBreakMinutes).toBe(0);
    expect(result.netWorkingMinutes).toBe(240);
    expect(result.potentialOvertimeMinutes).toBe(0);
    expect(result.payableRegularMinutes).toBe(240);
    expect(result.payableOvertimeMinutes).toBe(0);
    expect(result.employeeStatusMessage).toContain("Morning worked (4h 00m)");
    expect(result.employeeStatusMessage).toContain("Approved afternoon Casual Leave (Paid) (paid)");
  });

  it("handles FIRST_HALF leave where employee works afternoon (13:00–17:00) without false late flag", () => {
    const result = calculateDailyAttendance({
      workDate: "2026-12-29",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2026-12-29", "13:05", TZ), // within 10m grace of 13:00 midpoint
      rawClockOutAt: localDateTimeToUtc("2026-12-29", "17:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2026-12-29", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2026-12-29", "17:00", TZ),
      breakEvents: [],
      adjustments: [],
      policy: {
        breakHandlingMode: "FIXED_DEDUCTION",
        fixedBreakMinutes: 60,
        gracePeriodMinutes: 10,
        earlyGraceMinutes: 10,
        minimumFullDayMinutes: 480,
        overtimeThresholdMinutes: 480,
      },
      hasPendingReview: false,
      approvedLeave: {
        leaveRequestId: "lr-2",
        leaveTypeName: "Unpaid Leave",
        isPaid: false,
        halfDaySession: "FIRST_HALF",
      },
    });

    expect(result.status).toBe("FINAL");
    expect(result.isLate).toBe(false);
    expect(result.isEarlyDeparture).toBe(false);
    expect(result.isMinimumHoursShort).toBe(false);
    expect(result.netWorkingMinutes).toBe(235);
    expect(result.payableRegularMinutes).toBe(235);
    expect(result.payableOvertimeMinutes).toBe(0);
    expect(result.employeeStatusMessage).toContain("unpaid");
  });
});
