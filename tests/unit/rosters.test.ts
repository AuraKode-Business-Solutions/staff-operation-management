import { describe, expect, it } from "vitest";
import {
  buildCoverageSummary,
  detectRosterConflicts,
  expandRotationPattern,
} from "@/modules/rosters/conflicts";
import {
  computeShiftWindow,
  listDatesInRange,
  localDateTimeToUtc,
} from "@/modules/rosters/time";

describe("Phase 4 time and overnight shift helpers", () => {
  it("converts local Asia/Kolkata time to exact UTC instant", () => {
    const dt = localDateTimeToUtc("2027-01-05", "09:00", "Asia/Kolkata");
    expect(dt.toISOString()).toBe("2027-01-05T03:30:00.000Z");
  });

  it("handles DST offset in America/New_York", () => {
    const winter = localDateTimeToUtc("2027-01-15", "09:00", "America/New_York");
    const summer = localDateTimeToUtc("2027-07-15", "09:00", "America/New_York");
    expect(winter.toISOString()).toBe("2027-01-15T14:00:00.000Z");
    expect(summer.toISOString()).toBe("2027-07-15T13:00:00.000Z");
  });

  it("anchors overnight shift to start workDate while ending on the next day", () => {
    const win = computeShiftWindow({
      workDate: "2027-01-05",
      startTime: "22:00",
      endTime: "06:00",
      shiftType: "OVERNIGHT",
      timezone: "Asia/Kolkata",
    });
    expect(win.workDate).toBe("2027-01-05");
    expect(win.crossesMidnight).toBe(true);
    expect(win.startAtUtc.toISOString()).toBe("2027-01-05T16:30:00.000Z");
    expect(win.endAtUtc.toISOString()).toBe("2027-01-06T00:30:00.000Z");
  });

  it("computes split shift outer window across two blocks", () => {
    const win = computeShiftWindow({
      workDate: "2027-01-05",
      startTime: "09:00",
      endTime: "13:00",
      shiftType: "SPLIT",
      timezone: "Asia/Kolkata",
      splitSegments: [
        { startTime: "09:00", endTime: "13:00" },
        { startTime: "17:00", endTime: "21:00" },
      ],
    });
    expect(win.crossesMidnight).toBe(false);
    expect(win.startTimeLocal).toBe("09:00");
    expect(win.endTimeLocal).toBe("21:00");
    expect(win.endAtUtc.getTime() - win.startAtUtc.getTime()).toBe(
      12 * 3_600_000,
    );
  });
});

describe("Phase 4 conflict detection, coverage, and rotation", () => {
  it("flags overnight spillover overlap with next-day morning shift", () => {
    const night = computeShiftWindow({
      workDate: "2027-01-05",
      startTime: "22:00",
      endTime: "07:00",
      shiftType: "OVERNIGHT",
      timezone: "UTC",
    });
    const morning = computeShiftWindow({
      workDate: "2027-01-06",
      startTime: "06:00",
      endTime: "14:00",
      shiftType: "FIXED",
      timezone: "UTC",
    });

    const conflicts = detectRosterConflicts({
      workplaceId: "wp-1",
      dates: ["2027-01-05", "2027-01-06"],
      assignments: [
        {
          id: "a1",
          employeeId: "emp-1",
          employeeName: "Alex",
          workplaceId: "wp-1",
          workDate: "2027-01-05",
          kind: "SHIFT",
          shiftTemplateId: "tpl-night",
          shiftName: "Night",
          startAtUtc: night.startAtUtc,
          endAtUtc: night.endAtUtc,
          crossesMidnight: true,
        },
        {
          id: "a2",
          employeeId: "emp-1",
          employeeName: "Alex",
          workplaceId: "wp-1",
          workDate: "2027-01-06",
          kind: "SHIFT",
          shiftTemplateId: "tpl-morn",
          shiftName: "Morning",
          startAtUtc: morning.startAtUtc,
          endAtUtc: morning.endAtUtc,
          crossesMidnight: false,
        },
      ],
      holidays: [],
      shiftTemplates: [],
    });

    expect(conflicts.some((c) => c.code === "OVERLAPPING_SHIFTS")).toBe(true);
  });

  it("flags shift on weekly off as ERROR and holiday shift as WARNING", () => {
    const day = computeShiftWindow({
      workDate: "2027-01-05",
      startTime: "09:00",
      endTime: "17:00",
      shiftType: "FIXED",
      timezone: "UTC",
    });
    const conflicts = detectRosterConflicts({
      workplaceId: "wp-1",
      dates: ["2027-01-05"],
      assignments: [
        {
          id: "a1",
          employeeId: "emp-1",
          employeeName: "Sam",
          workplaceId: "wp-1",
          workDate: "2027-01-05",
          kind: "SHIFT",
          shiftTemplateId: "tpl-morn",
          shiftName: "Morning",
          startAtUtc: day.startAtUtc,
          endAtUtc: day.endAtUtc,
          crossesMidnight: false,
        },
        {
          id: "a2",
          employeeId: "emp-1",
          employeeName: "Sam",
          workplaceId: "wp-1",
          workDate: "2027-01-05",
          kind: "WEEKLY_OFF",
          shiftTemplateId: null,
          shiftName: null,
          startAtUtc: null,
          endAtUtc: null,
          crossesMidnight: false,
        },
      ],
      holidays: [{ holidayDate: "2027-01-05", workplaceId: "wp-1", name: "Branch Day" }],
      shiftTemplates: [],
    });

    expect(conflicts.find((c) => c.code === "SHIFT_ON_WEEKLY_OFF")?.severity).toBe("ERROR");
    expect(conflicts.find((c) => c.code === "SHIFT_ON_HOLIDAY")?.severity).toBe("WARNING");
  });

  it("computes coverage shortages skipping holidays", () => {
    const coverage = buildCoverageSummary({
      workplaceId: "wp-1",
      dates: ["2027-01-05", "2027-01-06"],
      assignments: [],
      holidays: [{ holidayDate: "2027-01-06", workplaceId: "wp-1", name: "Closed" }],
      shiftTemplates: [
        {
          id: "tpl-morn",
          code: "MORN",
          name: "Morning",
          workplaceId: "wp-1",
          minimumHeadcount: 2,
          isActive: true,
        },
      ],
    });
    expect(coverage[0]?.shortage).toBe(2);
    expect(coverage[1]?.isHoliday).toBe(true);
  });

  it("expands a 14-day staggered rotating pattern", () => {
    const dates = listDatesInRange("2027-01-04", "2027-01-17");
    expect(dates).toHaveLength(14);
    const pattern = [
      { kind: "SHIFT" as const, shiftTemplateId: "M" },
      { kind: "SHIFT" as const, shiftTemplateId: "E" },
      { kind: "WEEKLY_OFF" as const },
    ];
    const emp0 = expandRotationPattern({ dates, pattern, offsetDays: 0 });
    const emp1 = expandRotationPattern({ dates, pattern, offsetDays: 1 });
    expect(emp0[0]?.step.kind).toBe("SHIFT");
    expect(emp1[1]?.step.kind).toBe("WEEKLY_OFF");
  });
});
