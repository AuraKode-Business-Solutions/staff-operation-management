import { describe, expect, it } from "vitest";
import {
  calculateDailyAttendance,
  formatDurationMinutes,
} from "@/modules/attendance/calculator";
import { localDateTimeToUtc } from "@/modules/rosters/time";

const TZ = "Asia/Kolkata";
const BASE_POLICY = {
  breakHandlingMode: "FIXED_DEDUCTION" as const,
  fixedBreakMinutes: 60,
  gracePeriodMinutes: 10,
  earlyGraceMinutes: 10,
  minimumFullDayMinutes: 480,
  overtimeThresholdMinutes: 480,
};

describe("Phase 6 breaks, hours, grace boundaries, and overtime engine", () => {
  it("calculates 09:00-18:00 fixed 60m lunch as 8h 00m net work without double deduction", () => {
    const res = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [
        {
          id: "b1",
          eventType: "BREAK_START",
          occurredAt: localDateTimeToUtc("2027-01-05", "13:00", TZ),
        },
        {
          id: "b2",
          eventType: "BREAK_END",
          occurredAt: localDateTimeToUtc("2027-01-05", "13:30", TZ),
        },
      ],
      adjustments: [],
      policy: BASE_POLICY,
      hasPendingReview: false,
    });
    expect(res.presenceMinutes).toBe(540);
    expect(res.deductedBreakMinutes).toBe(60);
    expect(res.netWorkingMinutes).toBe(480);
    expect(formatDurationMinutes(res.netWorkingMinutes)).toBe("8h 00m");
    expect(res.status).toBe("FINAL");
    expect(res.payableRegularMinutes).toBe(480);
  });

  it("calculates two actual breaks (15m + 30m = 45m) as 8h 15m net work", () => {
    const res = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [
        { id: "s1", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-05", "11:00", TZ) },
        { id: "e1", eventType: "BREAK_END", occurredAt: localDateTimeToUtc("2027-01-05", "11:15", TZ) },
        { id: "s2", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-05", "13:30", TZ) },
        { id: "e2", eventType: "BREAK_END", occurredAt: localDateTimeToUtc("2027-01-05", "14:00", TZ) },
      ],
      adjustments: [],
      policy: { ...BASE_POLICY, breakHandlingMode: "ACTUAL_PUNCHES" },
      hasPendingReview: false,
    });
    expect(res.actualBreakMinutes).toBe(45);
    expect(res.deductedBreakMinutes).toBe(45);
    expect(res.netWorkingMinutes).toBe(495);
    expect(formatDurationMinutes(res.netWorkingMinutes)).toBe("8h 15m");
  });

  it("supports GREATER_OF_FIXED_OR_ACTUAL without double deduction", () => {
    const res = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [
        { id: "s1", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-05", "13:00", TZ) },
        { id: "e1", eventType: "BREAK_END", occurredAt: localDateTimeToUtc("2027-01-05", "14:15", TZ) },
      ],
      adjustments: [],
      policy: { ...BASE_POLICY, breakHandlingMode: "GREATER_OF_FIXED_OR_ACTUAL", fixedBreakMinutes: 60 },
      hasPendingReview: false,
    });
    expect(res.deductedBreakMinutes).toBe(75);
    expect(res.netWorkingMinutes).toBe(465);
    expect(res.isMinimumHoursShort).toBe(true);
  });

  it("enforces exact grace boundaries for late arrival and early departure", () => {
    // At exact grace threshold (09:10) -> ON TIME
    const onTime = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:10", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "17:50", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [],
      adjustments: [],
      policy: BASE_POLICY,
      hasPendingReview: false,
    });
    expect(onTime.isLate).toBe(false);
    expect(onTime.isEarlyDeparture).toBe(false);

    // 1 minute past threshold -> LATE & EARLY
    const past = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:12", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "17:40", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [],
      adjustments: [],
      policy: BASE_POLICY,
      hasPendingReview: false,
    });
    expect(past.isLate).toBe(true);
    expect(past.lateMinutes).toBe(12);
    expect(past.isEarlyDeparture).toBe(true);
    expect(past.earlyDepartureMinutes).toBe(20);
    expect(past.exceptionReasons.some((r) => r.includes("12 minutes after your shift started"))).toBe(true);
  });

  it("handles overnight shift with break across midnight", () => {
    const res = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "22:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-06", "06:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "22:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-06", "06:00", TZ),
      breakEvents: [
        { id: "s1", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-06", "01:30", TZ) },
        { id: "e1", eventType: "BREAK_END", occurredAt: localDateTimeToUtc("2027-01-06", "02:00", TZ) },
      ],
      adjustments: [],
      policy: { ...BASE_POLICY, breakHandlingMode: "ACTUAL_PUNCHES" },
      hasPendingReview: false,
    });
    expect(res.presenceMinutes).toBe(480);
    expect(res.deductedBreakMinutes).toBe(30);
    expect(res.netWorkingMinutes).toBe(450);
    expect(res.status).toBe("FINAL");
  });

  it("flags unfinished break as NEEDS_REVIEW and keeps payable minutes 0 until fixed", () => {
    const unclosed = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [
        { id: "s1", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-05", "15:00", TZ) },
      ],
      adjustments: [],
      policy: { ...BASE_POLICY, breakHandlingMode: "ACTUAL_PUNCHES" },
      hasPendingReview: false,
    });
    expect(unclosed.hasUnclosedBreak).toBe(true);
    expect(unclosed.isIncomplete).toBe(true);
    expect(unclosed.status).toBe("NEEDS_REVIEW");
    expect(unclosed.payableRegularMinutes).toBe(0);

    const fixed = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [
        { id: "s1", eventType: "BREAK_START", occurredAt: localDateTimeToUtc("2027-01-05", "15:00", TZ) },
      ],
      adjustments: [
        {
          id: "adj1",
          adjustmentType: "BREAK_MINUTES_OVERRIDE",
          effectiveTimeUtc: null,
          overrideMinutes: 30,
          reason: "Confirmed 30m break",
        },
      ],
      policy: { ...BASE_POLICY, breakHandlingMode: "ACTUAL_PUNCHES" },
      hasPendingReview: false,
    });
    expect(fixed.hasUnclosedBreak).toBe(false);
    expect(fixed.netWorkingMinutes).toBe(510);
    expect(fixed.status).toBe("FINAL");
    expect(fixed.potentialOvertimeMinutes).toBe(30);
    expect(fixed.approvedOvertimeMinutes).toBe(0);
  });

  it("separates potential overtime from explicitly approved overtime", () => {
    const res = calculateDailyAttendance({
      workDate: "2027-01-05",
      timezone: TZ,
      rawClockInAt: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      rawClockOutAt: localDateTimeToUtc("2027-01-05", "20:00", TZ),
      scheduledStartAtUtc: localDateTimeToUtc("2027-01-05", "09:00", TZ),
      scheduledEndAtUtc: localDateTimeToUtc("2027-01-05", "18:00", TZ),
      breakEvents: [],
      adjustments: [
        {
          id: "ot1",
          adjustmentType: "OVERTIME_APPROVAL",
          effectiveTimeUtc: null,
          overrideMinutes: 90,
          reason: "Approved 1.5h OT",
        },
      ],
      policy: BASE_POLICY,
      hasPendingReview: false,
    });
    expect(res.netWorkingMinutes).toBe(600);
    expect(res.potentialOvertimeMinutes).toBe(120);
    expect(res.approvedOvertimeMinutes).toBe(90);
    expect(res.payableRegularMinutes).toBe(480);
    expect(res.payableOvertimeMinutes).toBe(90);
  });
});
