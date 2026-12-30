/**
 * Pure deterministic breaks, working hours, grace boundary, exception flags,
 * and overtime calculation engine (Phase 6).
 *
 * Implements docs/calculation-vocabulary.md verbatim:
 *   - No double break deduction (applies only the resolved policy mode)
 *   - Exact grace thresholds (at threshold = on time; past threshold = LATE / EARLY)
 *   - Unfinished breaks or missing clock-out -> INCOMPLETE / NEEDS_REVIEW (never final!)
 *   - Potential overtime separated from explicitly approved overtime
 *   - Zero DB or React imports; identical inputs always yield identical outputs.
 */

import type {
  AdjustmentType,
  BreakEventType,
  DailyRecordStatus,
} from "@prisma/client";
import type { BreakHandlingMode } from "../shared/vocabulary";

export interface BreakEventInput {
  id: string;
  eventType: BreakEventType;
  occurredAt: Date;
}

export interface AdjustmentInput {
  id: string;
  adjustmentType: AdjustmentType;
  effectiveTimeUtc: Date | null;
  overrideMinutes: number | null;
  reason: string;
}

export interface DailyCalcInput {
  workDate: string; // YYYY-MM-DD (stable owner date)
  timezone: string;
  rawClockInAt: Date | null;
  rawClockOutAt: Date | null;
  scheduledStartAtUtc: Date | null;
  scheduledEndAtUtc: Date | null;
  breakEvents: BreakEventInput[];
  adjustments: AdjustmentInput[];
  policy: {
    breakHandlingMode: BreakHandlingMode;
    fixedBreakMinutes: number;
    gracePeriodMinutes: number;
    earlyGraceMinutes: number;
    minimumFullDayMinutes: number;
    overtimeThresholdMinutes: number;
  };
  hasPendingReview: boolean;
  shiftAssignmentRevisionId?: string | null;
  policyVersionId?: string | null;
  isUnscheduled?: boolean;
}

export interface PairedBreak {
  startEventId: string;
  endEventId: string | null;
  startAt: Date;
  endAt: Date | null;
  durationMinutes: number;
  isOpen: boolean;
}

export interface DailyCalcResult {
  effectiveClockInAt: Date | null;
  effectiveClockOutAt: Date | null;
  breakHandlingMode: BreakHandlingMode;
  pairedBreaks: PairedBreak[];
  actualBreakMinutes: number;
  fixedBreakMinutes: number;
  deductedBreakMinutes: number;
  hasUnclosedBreak: boolean;
  openBreakStartAt: Date | null;
  presenceMinutes: number;
  netWorkingMinutes: number;
  isLate: boolean;
  lateMinutes: number;
  isEarlyDeparture: boolean;
  earlyDepartureMinutes: number;
  isMinimumHoursShort: boolean;
  potentialOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  isIncomplete: boolean;
  status: DailyRecordStatus;
  exceptionReasons: string[];
  payableRegularMinutes: number;
  payableOvertimeMinutes: number;
  employeeStatusMessage: string;
  trace: Record<string, unknown>;
}

/**
 * Formats integer minutes as human-readable e.g. "8h 15m" or "45m".
 */
export function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h 00m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/**
 * Pairs chronological BREAK_START / BREAK_END events.
 * Unpaired trailing BREAK_START marks `hasUnclosedBreak = true`.
 */
export function pairBreakEvents(events: BreakEventInput[]): {
  paired: PairedBreak[];
  totalMinutes: number;
  hasUnclosedBreak: boolean;
  openBreakStartAt: Date | null;
} {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const paired: PairedBreak[] = [];
  let activeStart: BreakEventInput | null = null;
  let totalMinutes = 0;

  for (const ev of sorted) {
    if (ev.eventType === "BREAK_START") {
      if (activeStart) {
        // Previous break was never closed before another started
        paired.push({
          startEventId: activeStart.id,
          endEventId: null,
          startAt: activeStart.occurredAt,
          endAt: null,
          durationMinutes: 0,
          isOpen: true,
        });
      }
      activeStart = ev;
    } else if (ev.eventType === "BREAK_END" && activeStart) {
      const mins = Math.max(
        0,
        Math.round(
          (ev.occurredAt.getTime() - activeStart.occurredAt.getTime()) / 60_000,
        ),
      );
      totalMinutes += mins;
      paired.push({
        startEventId: activeStart.id,
        endEventId: ev.id,
        startAt: activeStart.occurredAt,
        endAt: ev.occurredAt,
        durationMinutes: mins,
        isOpen: false,
      });
      activeStart = null;
    }
  }

  if (activeStart) {
    paired.push({
      startEventId: activeStart.id,
      endEventId: null,
      startAt: activeStart.occurredAt,
      endAt: null,
      durationMinutes: 0,
      isOpen: true,
    });
  }

  const openEntry = paired.find((p) => p.isOpen) ?? null;

  return {
    paired,
    totalMinutes,
    hasUnclosedBreak: Boolean(openEntry),
    openBreakStartAt: openEntry?.startAt ?? null,
  };
}

export function calculateDailyAttendance(input: DailyCalcInput): DailyCalcResult {
  // Apply approved adjustments in chronological order (latest wins per type)
  let effectiveClockInAt = input.rawClockInAt;
  let effectiveClockOutAt = input.rawClockOutAt;
  let breakMinutesOverride: number | null = null;
  let closedUnfinishedBreakAt: Date | null = null;
  let approvedOvertimeSum = 0;
  let hasOvertimeApproval = false;

  for (const adj of input.adjustments) {
    if (adj.adjustmentType === "CLOCK_IN_TIME" && adj.effectiveTimeUtc) {
      effectiveClockInAt = adj.effectiveTimeUtc;
    } else if (adj.adjustmentType === "CLOCK_OUT_TIME" && adj.effectiveTimeUtc) {
      effectiveClockOutAt = adj.effectiveTimeUtc;
    } else if (
      adj.adjustmentType === "BREAK_MINUTES_OVERRIDE" &&
      typeof adj.overrideMinutes === "number"
    ) {
      breakMinutesOverride = adj.overrideMinutes;
    } else if (
      adj.adjustmentType === "CLOSE_UNFINISHED_BREAK" &&
      adj.effectiveTimeUtc
    ) {
      closedUnfinishedBreakAt = adj.effectiveTimeUtc;
    } else if (
      adj.adjustmentType === "OVERTIME_APPROVAL" &&
      typeof adj.overrideMinutes === "number"
    ) {
      approvedOvertimeSum = adj.overrideMinutes;
      hasOvertimeApproval = true;
    }
  }

  // Synthesize virtual BREAK_END only inside calculation when manager approved CLOSE_UNFINISHED_BREAK
  const effectiveBreaks: BreakEventInput[] = [...input.breakEvents];
  const initialPair = pairBreakEvents(effectiveBreaks);
  if (initialPair.hasUnclosedBreak && closedUnfinishedBreakAt) {
    effectiveBreaks.push({
      id: "adj-close-break",
      eventType: "BREAK_END",
      occurredAt: closedUnfinishedBreakAt,
    });
  }

  const breakSummary = pairBreakEvents(effectiveBreaks);
  const actualBreakMinutes =
    breakMinutesOverride !== null ? breakMinutesOverride : breakSummary.totalMinutes;
  const hasUnclosedBreak =
    breakMinutesOverride !== null ? false : breakSummary.hasUnclosedBreak;
  const fixedBreakMinutes = Math.max(0, input.policy.fixedBreakMinutes);

  const exceptionReasons: string[] = [];

  // Incomplete check (missing clock-in or clock-out)
  const isMissingPunch = !effectiveClockInAt || !effectiveClockOutAt;
  const isIncomplete = isMissingPunch || hasUnclosedBreak;

  let presenceMinutes = 0;
  let deductedBreakMinutes = 0;
  let netWorkingMinutes = 0;

  if (effectiveClockInAt && effectiveClockOutAt) {
    presenceMinutes = Math.max(
      0,
      Math.round(
        (effectiveClockOutAt.getTime() - effectiveClockInAt.getTime()) / 60_000,
      ),
    );

    // Strictly apply ONLY the configured break mode (NO double deduction!)
    if (breakMinutesOverride !== null) {
      deductedBreakMinutes = breakMinutesOverride;
    } else if (input.policy.breakHandlingMode === "FIXED_DEDUCTION") {
      deductedBreakMinutes = Math.min(presenceMinutes, fixedBreakMinutes);
    } else if (input.policy.breakHandlingMode === "ACTUAL_PUNCHES") {
      deductedBreakMinutes = Math.min(presenceMinutes, actualBreakMinutes);
    } else {
      deductedBreakMinutes = Math.min(
        presenceMinutes,
        Math.max(fixedBreakMinutes, actualBreakMinutes),
      );
    }

    netWorkingMinutes = Math.max(0, presenceMinutes - deductedBreakMinutes);
  }

  // Late arrival check (exact boundary: <= scheduledStart + grace is ON TIME!)
  let isLate = false;
  let lateMinutes = 0;
  if (effectiveClockInAt && input.scheduledStartAtUtc) {
    const thresholdMs =
      input.scheduledStartAtUtc.getTime() +
      input.policy.gracePeriodMinutes * 60_000;
    if (effectiveClockInAt.getTime() > thresholdMs) {
      isLate = true;
      lateMinutes = Math.max(
        1,
        Math.round(
          (effectiveClockInAt.getTime() - input.scheduledStartAtUtc.getTime()) /
            60_000,
        ),
      );
      exceptionReasons.push(
        `Clocked in ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} after your shift started`,
      );
    }
  }

  // Early departure check (exact boundary: >= scheduledEnd - earlyGrace is OK!)
  let isEarlyDeparture = false;
  let earlyDepartureMinutes = 0;
  if (effectiveClockOutAt && input.scheduledEndAtUtc) {
    const earlyThresholdMs =
      input.scheduledEndAtUtc.getTime() -
      input.policy.earlyGraceMinutes * 60_000;
    if (effectiveClockOutAt.getTime() < earlyThresholdMs) {
      isEarlyDeparture = true;
      earlyDepartureMinutes = Math.max(
        1,
        Math.round(
          (input.scheduledEndAtUtc.getTime() - effectiveClockOutAt.getTime()) /
            60_000,
        ),
      );
      exceptionReasons.push(
        `Left ${earlyDepartureMinutes} minute${earlyDepartureMinutes === 1 ? "" : "s"} before your shift ended`,
      );
    }
  }

  if (hasUnclosedBreak) {
    exceptionReasons.push("Unfinished break needs manager review");
  }
  if (!effectiveClockOutAt && input.hasPendingReview) {
    exceptionReasons.push("Missed clock-out waiting for manager review");
  }
  if (input.isUnscheduled) {
    exceptionReasons.push("Unscheduled workday");
  }

  // Minimum hours check (complete days only)
  let isMinimumHoursShort = false;
  if (!isIncomplete && netWorkingMinutes < input.policy.minimumFullDayMinutes) {
    isMinimumHoursShort = true;
    exceptionReasons.push(
      `Worked ${formatDurationMinutes(netWorkingMinutes)}, below minimum ${formatDurationMinutes(input.policy.minimumFullDayMinutes)}`,
    );
  }

  // Overtime separation: potential != approved
  const potentialOvertimeMinutes =
    !isIncomplete && netWorkingMinutes > input.policy.overtimeThresholdMinutes
      ? netWorkingMinutes - input.policy.overtimeThresholdMinutes
      : 0;
  const approvedOvertimeMinutes = hasOvertimeApproval
    ? Math.min(Math.max(0, approvedOvertimeSum), potentialOvertimeMinutes)
    : 0;

  // Final status & payable exposure
  let status: DailyRecordStatus;
  if (hasUnclosedBreak) {
    status = "NEEDS_REVIEW";
  } else if (isMissingPunch) {
    status = input.hasPendingReview ? "NEEDS_REVIEW" : "OPEN";
  } else if (input.hasPendingReview) {
    status = "NEEDS_REVIEW";
  } else {
    status = "FINAL";
  }

  const payableRegularMinutes =
    status === "FINAL"
      ? Math.min(netWorkingMinutes, input.policy.overtimeThresholdMinutes)
      : 0;
  const payableOvertimeMinutes =
    status === "FINAL" ? approvedOvertimeMinutes : 0;

  // Plain-language employee status message
  let employeeStatusMessage: string;
  if (hasUnclosedBreak && !effectiveClockOutAt) {
    employeeStatusMessage = "On break";
  } else if (hasUnclosedBreak && effectiveClockOutAt) {
    employeeStatusMessage = "Waiting for manager review (unfinished break)";
  } else if (input.hasPendingReview) {
    employeeStatusMessage = "Waiting for manager review";
  } else if (!effectiveClockOutAt && isLate) {
    employeeStatusMessage = `Clocked in ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} after your shift started`;
  } else if (!effectiveClockOutAt) {
    employeeStatusMessage = "Clocked in — on time";
  } else if (isLate) {
    employeeStatusMessage = `Shift complete · Clocked in ${lateMinutes}m late`;
  } else if (isEarlyDeparture) {
    employeeStatusMessage = `Shift complete · Left ${earlyDepartureMinutes}m early`;
  } else {
    employeeStatusMessage = `Shift complete · ${formatDurationMinutes(netWorkingMinutes)} net work`;
  }

  return {
    effectiveClockInAt,
    effectiveClockOutAt,
    breakHandlingMode: input.policy.breakHandlingMode,
    pairedBreaks: breakSummary.paired,
    actualBreakMinutes,
    fixedBreakMinutes,
    deductedBreakMinutes,
    hasUnclosedBreak,
    openBreakStartAt: breakSummary.openBreakStartAt,
    presenceMinutes,
    netWorkingMinutes,
    isLate,
    lateMinutes,
    isEarlyDeparture,
    earlyDepartureMinutes,
    isMinimumHoursShort,
    potentialOvertimeMinutes,
    approvedOvertimeMinutes,
    isIncomplete,
    status,
    exceptionReasons,
    payableRegularMinutes,
    payableOvertimeMinutes,
    employeeStatusMessage,
    trace: {
      workDate: input.workDate,
      timezone: input.timezone,
      shiftAssignmentRevisionId: input.shiftAssignmentRevisionId ?? null,
      policyVersionId: input.policyVersionId ?? null,
      rawClockInAt: input.rawClockInAt?.toISOString() ?? null,
      rawClockOutAt: input.rawClockOutAt?.toISOString() ?? null,
      effectiveClockInAt: effectiveClockInAt?.toISOString() ?? null,
      effectiveClockOutAt: effectiveClockOutAt?.toISOString() ?? null,
      scheduledStartAtUtc: input.scheduledStartAtUtc?.toISOString() ?? null,
      scheduledEndAtUtc: input.scheduledEndAtUtc?.toISOString() ?? null,
      breakHandlingMode: input.policy.breakHandlingMode,
      breakMinutesOverride,
      adjustmentIds: input.adjustments.map((a) => a.id),
      gracePeriodMinutes: input.policy.gracePeriodMinutes,
      earlyGraceMinutes: input.policy.earlyGraceMinutes,
      minimumFullDayMinutes: input.policy.minimumFullDayMinutes,
      overtimeThresholdMinutes: input.policy.overtimeThresholdMinutes,
    },
  };
}
