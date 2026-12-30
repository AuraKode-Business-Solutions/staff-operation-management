/**
 * Pure deterministic leave calculation engine (Phase 7).
 *
 * Quantities use fixed-precision integer hundredths of a day to prevent
 * floating-point drift (100 = 1 day, 50 = 0.5 day, 1200 = 12 days).
 * Zero DB or React imports; identical inputs always yield identical outputs.
 */

import type {
  HalfDaySession,
  LeaveLedgerEntryType,
  LeaveRequestStatus,
} from "@prisma/client";

export interface SkippedLeaveDate {
  date: string; // YYYY-MM-DD
  reason: "WEEKLY_OFF" | "HOLIDAY";
  label: string;
}

export interface CountedLeaveDate {
  date: string; // YYYY-MM-DD
  halfDaySession: HalfDaySession;
  hundredths: number; // 100 or 50
  shiftName?: string | null;
  crossesMidnight?: boolean;
}

export interface LeavePreviewInput {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  halfDaySession: HalfDaySession;
  allowHalfDay: boolean;
  /** Published roster dates marked WEEKLY_OFF or HOLIDAY for this employee. */
  weeklyOffDates: Set<string>;
  /** Branch or organization holiday dates -> name. */
  holidaysByDate: Map<string, string>;
  /** Published shift info keyed by workDate (YYYY-MM-DD). */
  shiftsByDate?: Map<string, { shiftName: string | null; crossesMidnight: boolean }>;
  /** Existing active requests (PENDING / APPROVED / CANCEL_REQUESTED) for overlap checks. */
  existingRequests: Array<{
    id: string;
    status: LeaveRequestStatus;
    halfDaySession: HalfDaySession;
    countedDates: Array<{ date: string; halfDaySession: HalfDaySession }>;
  }>;
  /** Current available balance in hundredths. */
  availableHundredths: number;
  /** Pending requested balance in hundredths (for informational display). */
  pendingHundredths: number;
  /** Whether this leave type is paid (paid leave checks available balance). */
  isPaid: boolean;
}

export interface LeavePreviewResult {
  valid: boolean;
  errors: string[];
  countedDates: CountedLeaveDate[];
  skippedDates: SkippedLeaveDate[];
  totalHundredths: number;
  projectedRemainingHundredths: number;
  overlappingRequestIds: string[];
}

export interface BalanceSummary {
  leaveTypeId: string;
  grantedHundredths: number; // OPENING + GRANT + ACCRUAL + CARRYOVER + positive ADJUSTMENT
  usedHundredths: number; // abs(LEAVE_APPROVED) - REVERSAL (floored at 0)
  pendingHundredths: number; // sum of PENDING requests
  availableHundredths: number; // exact sum of ledger deltaHundredths
}

export const HALF_DAY_HUNDREDTHS = 50;
export const FULL_DAY_HUNDREDTHS = 100;

export function formatLeaveDays(hundredths: number): string {
  const isNegative = hundredths < 0;
  const abs = Math.abs(hundredths);
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  let numStr: string;
  if (rem === 0) {
    numStr = `${whole}`;
  } else if (rem % 10 === 0) {
    numStr = `${whole}.${rem / 10}`;
  } else {
    numStr = `${whole}.${String(rem).padStart(2, "0")}`;
  }
  const unit = abs > 0 && abs <= 100 ? "day" : "days";
  return `${isNegative ? "-" : ""}${numStr} ${unit}`;
}

export function formatHalfDayLabel(session: HalfDaySession): string {
  if (session === "FIRST_HALF") return "Morning (first half)";
  if (session === "SECOND_HALF") return "Afternoon (second half)";
  return "Full day";
}

export function enumerateIsoDates(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return out;
  }
  if (end.getTime() < start.getTime()) {
    return out;
  }
  // Cap at 62 days per single request to stay safe.
  const cursor = new Date(start.getTime());
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 62) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return out;
}

export function sessionsOverlap(
  a: HalfDaySession,
  b: HalfDaySession,
): boolean {
  if (a === "FULL_DAY" || b === "FULL_DAY") return true;
  return a === b;
}

export function computeLeaveRequestPreview(
  input: LeavePreviewInput,
): LeavePreviewResult {
  const errors: string[] = [];
  const countedDates: CountedLeaveDate[] = [];
  const skippedDates: SkippedLeaveDate[] = [];
  const overlappingRequestIds = new Set<string>();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
    errors.push("Start date must be a valid YYYY-MM-DD date.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) {
    errors.push("End date must be a valid YYYY-MM-DD date.");
  }
  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      countedDates,
      skippedDates,
      totalHundredths: 0,
      projectedRemainingHundredths: input.availableHundredths,
      overlappingRequestIds: [],
    };
  }

  if (input.endDate < input.startDate) {
    errors.push("End date cannot be earlier than start date.");
  }

  const allDates = enumerateIsoDates(input.startDate, input.endDate);
  if (allDates.length === 0) {
    errors.push("Choose a valid date range (up to 62 days).");
  }

  if (input.halfDaySession !== "FULL_DAY") {
    if (!input.allowHalfDay) {
      errors.push("This leave type only allows full-day requests.");
    }
    if (input.startDate !== input.endDate) {
      errors.push(
        "Half-day leave must be for a single date. Set the same start and end date.",
      );
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      countedDates,
      skippedDates,
      totalHundredths: 0,
      projectedRemainingHundredths: input.availableHundredths,
      overlappingRequestIds: [],
    };
  }

  for (const date of allDates) {
    const holidayName = input.holidaysByDate.get(date);
    if (holidayName) {
      skippedDates.push({
        date,
        reason: "HOLIDAY",
        label: `Branch holiday: ${holidayName}`,
      });
      continue;
    }

    if (input.weeklyOffDates.has(date)) {
      skippedDates.push({
        date,
        reason: "WEEKLY_OFF",
        label: "Scheduled weekly day off",
      });
      continue;
    }

    const shiftInfo = input.shiftsByDate?.get(date);
    const hundredths =
      input.halfDaySession === "FULL_DAY"
        ? FULL_DAY_HUNDREDTHS
        : HALF_DAY_HUNDREDTHS;

    countedDates.push({
      date,
      halfDaySession: input.halfDaySession,
      hundredths,
      shiftName: shiftInfo?.shiftName ?? null,
      crossesMidnight: shiftInfo?.crossesMidnight ?? false,
    });
  }

  if (countedDates.length === 0) {
    errors.push(
      "All selected dates are holidays or weekly days off — no leave days would be used.",
    );
  }

  // Overlap detection against PENDING, APPROVED, CANCEL_REQUESTED requests
  const activeStatuses = new Set<LeaveRequestStatus>([
    "PENDING",
    "APPROVED",
    "CANCEL_REQUESTED",
  ]);
  for (const req of input.existingRequests) {
    if (!activeStatuses.has(req.status)) continue;
    for (const c of countedDates) {
      const hit = req.countedDates.some(
        (existing) =>
          existing.date === c.date &&
          sessionsOverlap(existing.halfDaySession, c.halfDaySession),
      );
      if (hit) {
        overlappingRequestIds.add(req.id);
      }
    }
  }

  if (overlappingRequestIds.size > 0) {
    errors.push(
      "You already have a pending or approved leave request overlapping one or more selected dates.",
    );
  }

  const totalHundredths = countedDates.reduce((s, d) => s + d.hundredths, 0);
  const projectedRemainingHundredths =
    input.availableHundredths - totalHundredths;

  if (input.isPaid && totalHundredths > input.availableHundredths) {
    errors.push(
      `Not enough available balance. You have ${formatLeaveDays(input.availableHundredths)} available, and this request uses ${formatLeaveDays(totalHundredths)}.`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    countedDates,
    skippedDates,
    totalHundredths,
    projectedRemainingHundredths,
    overlappingRequestIds: [...overlappingRequestIds],
  };
}

export function summarizeLeaveBalance(
  leaveTypeId: string,
  entries: Array<{
    entryType: LeaveLedgerEntryType;
    deltaHundredths: number;
  }>,
  pendingHundredths: number,
): BalanceSummary {
  let availableHundredths = 0;
  let grantedHundredths = 0;
  let spentHundredths = 0;
  let reversedHundredths = 0;

  for (const e of entries) {
    availableHundredths += e.deltaHundredths;
    if (
      e.entryType === "OPENING" ||
      e.entryType === "GRANT" ||
      e.entryType === "ACCRUAL" ||
      e.entryType === "CARRYOVER"
    ) {
      grantedHundredths += e.deltaHundredths;
    } else if (e.entryType === "ADJUSTMENT" && e.deltaHundredths > 0) {
      grantedHundredths += e.deltaHundredths;
    } else if (e.entryType === "ADJUSTMENT" && e.deltaHundredths < 0) {
      spentHundredths += Math.abs(e.deltaHundredths);
    } else if (e.entryType === "LEAVE_APPROVED") {
      spentHundredths += Math.abs(e.deltaHundredths);
    } else if (e.entryType === "REVERSAL") {
      reversedHundredths += e.deltaHundredths;
    }
  }

  return {
    leaveTypeId,
    grantedHundredths,
    usedHundredths: Math.max(0, spentHundredths - reversedHundredths),
    pendingHundredths,
    availableHundredths,
  };
}

export interface CoverageWindowInput {
  date: string;
  requestedEmployeeId: string;
  requestedHalfDaySession: HalfDaySession;
  requesterShift: {
    startAtUtc: Date | null;
    endAtUtc: Date | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
    timezone: string;
    minimumHeadcount: number;
  } | null;
  branchShifts: Array<{
    employeeId: string;
    employeeName: string;
    kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
    startAtUtc: Date | null;
    endAtUtc: Date | null;
    minimumHeadcount: number;
  }>;
  approvedLeavesForDate: Array<{
    employeeId: string;
    employeeName: string;
    halfDaySession: HalfDaySession;
  }>;
}

export interface CoverageWindowResult {
  date: string;
  requestedWindowLabel: string;
  scheduledNames: string[];
  availableWorkingNames: string[];
  offNames: string[];
  onLeaveNames: string[];
  minimumRequired: number;
  hasPublishedShifts: boolean;
  isShortStaffed: boolean;
  warningMessage: string | null;
}

function formatTimeInZone(ms: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/**
 * Evaluates projected branch coverage specifically during the requested
 * full-day or half-day shift window (e.g. 13:00–17:00 for Afternoon leave).
 *
 * Boundary rule: `isShortStaffed` is strictly `availableWorkingNames.length < minimumRequired`.
 * When approving leaves exactly `minimumRequired` staff working, NO warning is shown.
 */
export function evaluateBranchCoverageForDate(
  input: CoverageWindowInput,
): CoverageWindowResult {
  let winStartMs: number | null = null;
  let winEndMs: number | null = null;
  let requestedWindowLabel = formatHalfDayLabel(input.requestedHalfDaySession);

  if (input.requesterShift?.startAtUtc && input.requesterShift?.endAtUtc) {
    const s = input.requesterShift.startAtUtc.getTime();
    const e = input.requesterShift.endAtUtc.getTime();
    const mid = Math.round((s + e) / 2);
    const tz = input.requesterShift.timezone;

    if (input.requestedHalfDaySession === "FIRST_HALF") {
      winStartMs = s;
      winEndMs = mid;
      requestedWindowLabel = `${formatTimeInZone(s, tz)}–${formatTimeInZone(mid, tz)}`;
    } else if (input.requestedHalfDaySession === "SECOND_HALF") {
      winStartMs = mid;
      winEndMs = e;
      requestedWindowLabel = `${formatTimeInZone(mid, tz)}–${formatTimeInZone(e, tz)}`;
    } else {
      winStartMs = s;
      winEndMs = e;
      requestedWindowLabel =
        input.requesterShift.startTimeLocal && input.requesterShift.endTimeLocal
          ? `${input.requesterShift.startTimeLocal}–${input.requesterShift.endTimeLocal}`
          : `${formatTimeInZone(s, tz)}–${formatTimeInZone(e, tz)}`;
    }
  }

  // Only teammates whose approved leave actually overlaps the requested window
  // are considered absent during that window.
  const onLeaveEmpIds = new Set<string>();
  const onLeaveNames: string[] = [];
  for (const bl of input.approvedLeavesForDate) {
    if (bl.employeeId === input.requestedEmployeeId) continue;
    if (!sessionsOverlap(bl.halfDaySession, input.requestedHalfDaySession)) {
      continue;
    }
    if (!onLeaveEmpIds.has(bl.employeeId)) {
      onLeaveEmpIds.add(bl.employeeId);
      onLeaveNames.push(bl.employeeName);
    }
  }

  let hasPublishedShifts = Boolean(input.requesterShift);
  let minimumRequired = input.requesterShift
    ? Math.max(1, input.requesterShift.minimumHeadcount)
    : 0;

  const scheduledNames: string[] = [];
  const availableWorkingNames: string[] = [];
  const offNames: string[] = [];

  for (const tm of input.branchShifts) {
    if (tm.employeeId === input.requestedEmployeeId) continue;

    if (tm.kind === "WEEKLY_OFF" || tm.kind === "HOLIDAY") {
      offNames.push(tm.employeeName);
      continue;
    }

    // For half-day / full-day windows with real timestamps, count only shifts
    // that actually overlap the requested hours.
    const overlapsWindow =
      winStartMs === null ||
      winEndMs === null ||
      !tm.startAtUtc ||
      !tm.endAtUtc ||
      (tm.startAtUtc.getTime() < winEndMs && tm.endAtUtc.getTime() > winStartMs);

    if (!overlapsWindow) {
      continue;
    }

    hasPublishedShifts = true;
    minimumRequired = Math.max(minimumRequired, Math.max(1, tm.minimumHeadcount));
    scheduledNames.push(tm.employeeName);
    if (!onLeaveEmpIds.has(tm.employeeId)) {
      availableWorkingNames.push(tm.employeeName);
    }
  }

  const isShortStaffed =
    hasPublishedShifts && availableWorkingNames.length < minimumRequired;
  const warningMessage = isShortStaffed
    ? availableWorkingNames.length === 0
      ? `Short-staffed during ${requestedWindowLabel}: 0 working if approved (minimum ${minimumRequired} required).`
      : `Short-staffed during ${requestedWindowLabel}: only ${availableWorkingNames.length} working if approved (minimum ${minimumRequired} required).`
    : null;

  return {
    date: input.date,
    requestedWindowLabel,
    scheduledNames,
    availableWorkingNames,
    offNames,
    onLeaveNames,
    minimumRequired,
    hasPublishedShifts,
    isShortStaffed,
    warningMessage,
  };
}
