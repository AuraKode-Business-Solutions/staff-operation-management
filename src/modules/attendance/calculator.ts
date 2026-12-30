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
  /** Optional approved leave covering this work date (Phase 7). Never inflates worked/OT minutes. */
  approvedLeave?: {
    leaveRequestId: string;
    leaveTypeName: string;
    isPaid: boolean;
    halfDaySession: "FULL_DAY" | "FIRST_HALF" | "SECOND_HALF";
  } | null;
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
    // On an approved half-day leave, do not deduct a full-day fixed lunch break
    // from a single half-shift worked without a break.
    const isHalfDayLeave =
      input.approvedLeave?.halfDaySession === "FIRST_HALF" ||
      input.approvedLeave?.halfDaySession === "SECOND_HALF";
    if (breakMinutesOverride !== null) {
      deductedBreakMinutes = breakMinutesOverride;
    } else if (input.policy.breakHandlingMode === "FIXED_DEDUCTION") {
      const effectiveFixed =
        isHalfDayLeave &&
        presenceMinutes < input.policy.overtimeThresholdMinutes
          ? 0
          : fixedBreakMinutes;
      deductedBreakMinutes = Math.min(presenceMinutes, effectiveFixed);
    } else if (input.policy.breakHandlingMode === "ACTUAL_PUNCHES") {
      deductedBreakMinutes = Math.min(presenceMinutes, actualBreakMinutes);
    } else {
      const effectiveFixed =
        isHalfDayLeave &&
        presenceMinutes < input.policy.overtimeThresholdMinutes
          ? 0
          : fixedBreakMinutes;
      deductedBreakMinutes = Math.min(
        presenceMinutes,
        Math.max(effectiveFixed, actualBreakMinutes),
      );
    }

    netWorkingMinutes = Math.max(0, presenceMinutes - deductedBreakMinutes);
  }

  const approvedLeave = input.approvedLeave ?? null;
  const shiftMidpointMs =
    input.scheduledStartAtUtc && input.scheduledEndAtUtc
      ? Math.round(
          (input.scheduledStartAtUtc.getTime() +
            input.scheduledEndAtUtc.getTime()) /
            2,
        )
      : null;

  // Adjust expected window for approved half-day leave (without inflating worked/OT minutes)
  const expectedStartMs =
    approvedLeave?.halfDaySession === "FIRST_HALF" && shiftMidpointMs !== null
      ? shiftMidpointMs
      : (input.scheduledStartAtUtc?.getTime() ?? null);
  const expectedEndMs =
    approvedLeave?.halfDaySession === "SECOND_HALF" && shiftMidpointMs !== null
      ? shiftMidpointMs
      : (input.scheduledEndAtUtc?.getTime() ?? null);
  const effectiveMinFullDayMinutes =
    approvedLeave?.halfDaySession === "FIRST_HALF" ||
    approvedLeave?.halfDaySession === "SECOND_HALF"
      ? Math.round(input.policy.minimumFullDayMinutes / 2)
      : input.policy.minimumFullDayMinutes;

  // Late arrival check (exact boundary: <= expectedStart + grace is ON TIME!)
  let isLate = false;
  let lateMinutes = 0;
  if (
    approvedLeave?.halfDaySession !== "FULL_DAY" &&
    effectiveClockInAt &&
    expectedStartMs !== null
  ) {
    const thresholdMs =
      expectedStartMs + input.policy.gracePeriodMinutes * 60_000;
    if (effectiveClockInAt.getTime() > thresholdMs) {
      isLate = true;
      lateMinutes = Math.max(
        1,
        Math.round((effectiveClockInAt.getTime() - expectedStartMs) / 60_000),
      );
      exceptionReasons.push(
        `Clocked in ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} after your shift started`,
      );
    }
  }

  // Early departure check (exact boundary: >= expectedEnd - earlyGrace is OK!)
  let isEarlyDeparture = false;
  let earlyDepartureMinutes = 0;
  if (
    approvedLeave?.halfDaySession !== "FULL_DAY" &&
    effectiveClockOutAt &&
    expectedEndMs !== null
  ) {
    const earlyThresholdMs =
      expectedEndMs - input.policy.earlyGraceMinutes * 60_000;
    if (effectiveClockOutAt.getTime() < earlyThresholdMs) {
      isEarlyDeparture = true;
      earlyDepartureMinutes = Math.max(
        1,
        Math.round((expectedEndMs - effectiveClockOutAt.getTime()) / 60_000),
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

  // Minimum hours check (complete days only).
  // On an approved half-day leave, do not raise a false minimum-hours flag
  // solely because the employee arrived or left within their allowed grace window.
  const isHalfDayApproved =
    approvedLeave?.halfDaySession === "FIRST_HALF" ||
    approvedLeave?.halfDaySession === "SECOND_HALF";
  const minHoursCheckThreshold =
    isHalfDayApproved && !isLate && !isEarlyDeparture
      ? Math.max(
          0,
          effectiveMinFullDayMinutes -
            (input.policy.gracePeriodMinutes + input.policy.earlyGraceMinutes),
        )
      : effectiveMinFullDayMinutes;
  let isMinimumHoursShort = false;
  if (
    approvedLeave?.halfDaySession !== "FULL_DAY" &&
    !isIncomplete &&
    netWorkingMinutes < minHoursCheckThreshold
  ) {
    isMinimumHoursShort = true;
    exceptionReasons.push(
      `Worked ${formatDurationMinutes(netWorkingMinutes)}, below minimum ${formatDurationMinutes(effectiveMinFullDayMinutes)}`,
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
  } else if (
    approvedLeave &&
    (approvedLeave.halfDaySession === "FIRST_HALF" ||
      approvedLeave.halfDaySession === "SECOND_HALF") &&
    effectiveClockOutAt
  ) {
    const workedPortion =
      approvedLeave.halfDaySession === "FIRST_HALF" ? "Afternoon" : "Morning";
    const leavePortion =
      approvedLeave.halfDaySession === "FIRST_HALF" ? "morning" : "afternoon";
    employeeStatusMessage = `${workedPortion} worked (${formatDurationMinutes(netWorkingMinutes)}) · Approved ${leavePortion} ${approvedLeave.leaveTypeName} (${approvedLeave.isPaid ? "paid" : "unpaid"})`;
  } else if (!effectiveClockOutAt && isLate) {
    employeeStatusMessage = `Clocked in ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} after your shift started`;
  } else if (!effectiveClockOutAt) {
    employeeStatusMessage = "Clocked in — on time";
  } else if (isLate) {
    employeeStatusMessage = `Shift complete · Clocked in ${lateMinutes}m late`;
  } else if (isEarlyDeparture) {
    employeeStatusMessage = `Shift complete · Left ${earlyDepartureMinutes}m early`;
  } else {
    employeeStatusMessage = `Shift complete · ${formatDurationMinutes(netWorkingMinutes)} worked after breaks`;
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
      effectiveMinimumFullDayMinutes: effectiveMinFullDayMinutes,
      overtimeThresholdMinutes: input.policy.overtimeThresholdMinutes,
      approvedLeave: approvedLeave
        ? {
            leaveRequestId: approvedLeave.leaveRequestId,
            leaveTypeName: approvedLeave.leaveTypeName,
            isPaid: approvedLeave.isPaid,
            halfDaySession: approvedLeave.halfDaySession,
            workedPortionLabel:
              approvedLeave.halfDaySession === "FIRST_HALF"
                ? "Afternoon worked"
                : approvedLeave.halfDaySession === "SECOND_HALF"
                  ? "Morning worked"
                  : null,
            leavePortionLabel:
              approvedLeave.halfDaySession === "FIRST_HALF"
                ? "Morning leave"
                : approvedLeave.halfDaySession === "SECOND_HALF"
                  ? "Afternoon leave"
                  : "Full-day leave",
          }
        : null,
    },
  };
}
