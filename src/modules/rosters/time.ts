/**
 * Pure timezone, overnight shift window, and date helpers for Phase 4 rosters.
 *
 * Uses built-in `Intl.DateTimeFormat` so IANA timezone conversions (including
 * DST transitions) stay deterministic without extra runtime dependencies.
 * Zero DB or React imports — reusable across services, UI, worker, and Phase 5.
 */

import type { ShiftType } from "@prisma/client";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface SplitSegment {
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

export interface ComputedShiftWindow {
  workDate: string; // YYYY-MM-DD (stable owner date — start date for overnight shifts)
  startAtUtc: Date;
  endAtUtc: Date;
  crossesMidnight: boolean;
  startTimeLocal: string;
  endTimeLocal: string;
  timezone: string;
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function isValidTimeHHMM(value: string): boolean {
  return HHMM_RE.test(value);
}

export function isValidIanaTimezone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function parseTimeToMinutes(hhmm: string): number {
  const m = HHMM_RE.exec(hhmm);
  if (!m) throw new Error(`Invalid time format "${hhmm}". Expected HH:mm.`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function listDatesInRange(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && out.length < 62) {
    out.push(cursor);
    cursor = addDaysIso(cursor, 1);
  }
  return out;
}

export function getNextMondayIso(referenceDate = new Date()): string {
  const d = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate(),
    ),
  );
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const delta = dow === 0 ? 1 : 8 - dow;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * Returns the UTC instant offset (in minutes) for an IANA timezone at a given UTC Date.
 * Positive for UTC+ (e.g. +330 for Asia/Kolkata), negative for UTC- (e.g. -300 for America/New_York).
 */
function getTimezoneOffsetMinutes(utcDate: Date, timezone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(utcDate);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - utcDate.getTime()) / 60_000);
}

/**
 * Converts a local calendar date (`YYYY-MM-DD`) and time (`HH:mm`) in an IANA
 * timezone to its exact UTC `Date`. Runs a two-pass offset adjustment so DST
 * transitions resolve cleanly.
 */
export function localDateTimeToUtc(
  isoDate: string,
  hhmm: string,
  timezone: string,
): Date {
  if (!isValidIsoDate(isoDate)) {
    throw new Error(`Invalid date "${isoDate}". Expected YYYY-MM-DD.`);
  }
  const minutes = parseTimeToMinutes(hhmm);
  const [y, m, d] = isoDate.split("-").map(Number);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;

  const naiveUtc = new Date(Date.UTC(y!, m! - 1, d!, hour, minute, 0, 0));
  const offset1 = getTimezoneOffsetMinutes(naiveUtc, timezone);
  const pass1 = new Date(naiveUtc.getTime() - offset1 * 60_000);
  const offset2 = getTimezoneOffsetMinutes(pass1, timezone);
  return offset2 === offset1
    ? pass1
    : new Date(naiveUtc.getTime() - offset2 * 60_000);
}

/**
 * Converts a UTC instant to its local calendar date (`YYYY-MM-DD`) in `timezone`.
 */
export function utcToLocalIsoDate(utcDate: Date, timezone: string): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(utcDate);
}

/**
 * Derives UTC shift boundaries from local shift rules.
 *
 * Overnight rule: if `shiftType === "OVERNIGHT"` or `endTime <= startTime`, the
 * shift ends on `addDaysIso(workDate, 1)`, while `workDate` stays anchored to
 * the start date in the workplace's IANA timezone.
 */
export function computeShiftWindow(input: {
  workDate: string;
  startTime: string;
  endTime: string;
  shiftType: ShiftType;
  timezone: string;
  splitSegments?: SplitSegment[] | null;
}): ComputedShiftWindow {
  const startMinutes = parseTimeToMinutes(input.startTime);
  const endMinutes = parseTimeToMinutes(input.endTime);

  const crossesMidnight =
    input.shiftType === "OVERNIGHT" || endMinutes <= startMinutes;

  if (
    input.shiftType === "SPLIT" &&
    input.splitSegments &&
    input.splitSegments.length >= 2
  ) {
    const first = input.splitSegments[0]!;
    const last = input.splitSegments[input.splitSegments.length - 1]!;
    const startAtUtc = localDateTimeToUtc(
      input.workDate,
      first.startTime,
      input.timezone,
    );
    const lastCrosses =
      parseTimeToMinutes(last.endTime) <= parseTimeToMinutes(first.startTime);
    const endDate = lastCrosses ? addDaysIso(input.workDate, 1) : input.workDate;
    const endAtUtc = localDateTimeToUtc(endDate, last.endTime, input.timezone);
    return {
      workDate: input.workDate,
      startAtUtc,
      endAtUtc,
      crossesMidnight: lastCrosses,
      startTimeLocal: first.startTime,
      endTimeLocal: last.endTime,
      timezone: input.timezone,
    };
  }

  const startAtUtc = localDateTimeToUtc(
    input.workDate,
    input.startTime,
    input.timezone,
  );
  const endDate = crossesMidnight ? addDaysIso(input.workDate, 1) : input.workDate;
  const endAtUtc = localDateTimeToUtc(endDate, input.endTime, input.timezone);

  return {
    workDate: input.workDate,
    startAtUtc,
    endAtUtc,
    crossesMidnight,
    startTimeLocal: input.startTime,
    endTimeLocal: input.endTime,
    timezone: input.timezone,
  };
}

/**
 * Formats an ISO date nicely for UI headers (e.g., "Mon, Jan 5").
 */
export function formatShortDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d);
}
