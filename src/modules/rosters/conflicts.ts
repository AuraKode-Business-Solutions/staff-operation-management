/**
 * Pure conflict detection, coverage calculation, and rotating-pattern helpers
 * for Phase 4 rosters.
 */

import type { AssignmentKind } from "@prisma/client";

export type ConflictSeverity = "ERROR" | "WARNING";

export type ConflictCode =
  | "OVERLAPPING_SHIFTS"
  | "SHIFT_ON_WEEKLY_OFF"
  | "SHIFT_ON_HOLIDAY"
  | "UNFILLED_COVERAGE";

export interface RosterConflict {
  code: ConflictCode;
  severity: ConflictSeverity;
  message: string;
  employeeId?: string;
  workDate: string;
  shiftTemplateId?: string;
  assignmentIds?: string[];
  assignedCount?: number;
  requiredCount?: number;
}

export interface ConflictAssignmentInput {
  id: string;
  employeeId: string;
  employeeName?: string;
  workplaceId: string;
  workDate: string; // YYYY-MM-DD
  kind: AssignmentKind;
  shiftTemplateId: string | null;
  shiftName: string | null;
  startAtUtc: Date | null;
  endAtUtc: Date | null;
  crossesMidnight: boolean;
}

export interface ConflictHolidayInput {
  holidayDate: string; // YYYY-MM-DD
  workplaceId: string | null;
  name: string;
}

export interface CoverageTemplateInput {
  id: string;
  name: string;
  code: string;
  workplaceId: string | null;
  minimumHeadcount: number;
  isActive: boolean;
}

export interface CoverageCell {
  workDate: string;
  shiftTemplateId: string;
  shiftName: string;
  shiftCode: string;
  assignedCount: number;
  requiredCount: number;
  shortage: number;
  isHoliday: boolean;
  holidayName: string | null;
}

export function intervalsOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

export function findHolidayForDate(
  holidays: ConflictHolidayInput[],
  workplaceId: string,
  date: string,
): ConflictHolidayInput | undefined {
  // Branch-specific holiday takes precedence over org-wide holiday on the same date.
  return (
    holidays.find(
      (h) => h.holidayDate === date && h.workplaceId === workplaceId,
    ) ?? holidays.find((h) => h.holidayDate === date && h.workplaceId === null)
  );
}

export function detectRosterConflicts(input: {
  workplaceId: string;
  dates: string[];
  assignments: ConflictAssignmentInput[];
  holidays: ConflictHolidayInput[];
  shiftTemplates: CoverageTemplateInput[];
}): RosterConflict[] {
  const conflicts: RosterConflict[] = [];

  // Group assignments by employee for overlap + weekly-off collision checks.
  const byEmployee = new Map<string, ConflictAssignmentInput[]>();
  for (const a of input.assignments) {
    const list = byEmployee.get(a.employeeId) ?? [];
    list.push(a);
    byEmployee.set(a.employeeId, list);
  }

  for (const [employeeId, list] of byEmployee.entries()) {
    const shifts = list
      .filter((a) => a.kind === "SHIFT" && a.startAtUtc && a.endAtUtc)
      .sort((a, b) => a.startAtUtc!.getTime() - b.startAtUtc!.getTime());

    // 1. Overlapping shift intervals (catches same-day & overnight spillovers!)
    for (let i = 0; i < shifts.length; i += 1) {
      const a = shifts[i]!;
      for (let j = i + 1; j < shifts.length; j += 1) {
        const b = shifts[j]!;
        if (b.startAtUtc!.getTime() >= a.endAtUtc!.getTime()) break;
        if (
          intervalsOverlap(
            a.startAtUtc!,
            a.endAtUtc!,
            b.startAtUtc!,
            b.endAtUtc!,
          )
        ) {
          const empLabel = a.employeeName ?? employeeId;
          conflicts.push({
            code: "OVERLAPPING_SHIFTS",
            severity: "ERROR",
            message: `${empLabel} has overlapping shifts (${a.shiftName ?? "Shift"} on ${a.workDate} and ${b.shiftName ?? "Shift"} on ${b.workDate}).`,
            employeeId,
            workDate: b.workDate,
            assignmentIds: [a.id, b.id],
          });
        }
      }
    }

    // 2. Shift assigned on the same date as a WEEKLY_OFF
    const offDates = new Set(
      list.filter((a) => a.kind === "WEEKLY_OFF").map((a) => a.workDate),
    );
    for (const s of shifts) {
      if (offDates.has(s.workDate)) {
        const empLabel = s.employeeName ?? employeeId;
        conflicts.push({
          code: "SHIFT_ON_WEEKLY_OFF",
          severity: "ERROR",
          message: `${empLabel} is scheduled for ${s.shiftName ?? "a shift"} on ${s.workDate}, which is also marked as a weekly day off.`,
          employeeId,
          workDate: s.workDate,
          assignmentIds: [s.id],
        });
      }
    }

    // 3. Shift assigned on a branch or org holiday (warning)
    for (const s of shifts) {
      const holiday = findHolidayForDate(
        input.holidays,
        input.workplaceId,
        s.workDate,
      );
      if (holiday) {
        const empLabel = s.employeeName ?? employeeId;
        conflicts.push({
          code: "SHIFT_ON_HOLIDAY",
          severity: "WARNING",
          message: `${empLabel} is scheduled on ${s.workDate} during holiday "${holiday.name}".`,
          employeeId,
          workDate: s.workDate,
          assignmentIds: [s.id],
        });
      }
    }
  }

  // 4. Unfilled minimum coverage per shift template & date (warning)
  const coverage = buildCoverageSummary(input);
  for (const cell of coverage) {
    if (!cell.isHoliday && cell.shortage > 0) {
      conflicts.push({
        code: "UNFILLED_COVERAGE",
        severity: "WARNING",
        message: `${cell.shiftName} on ${cell.workDate} has ${cell.assignedCount} of ${cell.requiredCount} needed staff (${cell.shortage} unfilled).`,
        workDate: cell.workDate,
        shiftTemplateId: cell.shiftTemplateId,
        assignedCount: cell.assignedCount,
        requiredCount: cell.requiredCount,
      });
    }
  }

  return conflicts;
}

export function buildCoverageSummary(input: {
  workplaceId: string;
  dates: string[];
  assignments: ConflictAssignmentInput[];
  holidays: ConflictHolidayInput[];
  shiftTemplates: CoverageTemplateInput[];
}): CoverageCell[] {
  const relevantTemplates = input.shiftTemplates.filter(
    (t) =>
      t.isActive &&
      (t.workplaceId === null || t.workplaceId === input.workplaceId) &&
      t.minimumHeadcount > 0,
  );

  const countMap = new Map<string, number>();
  for (const a of input.assignments) {
    if (a.kind !== "SHIFT" || !a.shiftTemplateId) continue;
    const key = `${a.workDate}::${a.shiftTemplateId}`;
    countMap.set(key, (countMap.get(key) ?? 0) + 1);
  }

  const cells: CoverageCell[] = [];
  for (const date of input.dates) {
    const holiday = findHolidayForDate(input.holidays, input.workplaceId, date);
    for (const tpl of relevantTemplates) {
      const assigned = countMap.get(`${date}::${tpl.id}`) ?? 0;
      const required = tpl.minimumHeadcount;
      cells.push({
        workDate: date,
        shiftTemplateId: tpl.id,
        shiftName: tpl.name,
        shiftCode: tpl.code,
        assignedCount: assigned,
        requiredCount: required,
        shortage: Math.max(0, required - assigned),
        isHoliday: Boolean(holiday),
        holidayName: holiday?.name ?? null,
      });
    }
  }

  return cells;
}

export type RotationStep =
  | { kind: "SHIFT"; shiftTemplateId: string }
  | { kind: "WEEKLY_OFF" };

/**
 * Expands a rotating shift pattern across `dates`, optionally offsetting by
 * `offsetDays` so different team members rotate smoothly without everyone
 * landing on the same day off.
 */
export function expandRotationPattern(input: {
  dates: string[];
  pattern: RotationStep[];
  offsetDays?: number;
}): Array<{ workDate: string; step: RotationStep }> {
  if (input.pattern.length === 0) return [];
  const offset = input.offsetDays ?? 0;
  return input.dates.map((workDate, idx) => {
    const stepIdx = (idx + offset) % input.pattern.length;
    return {
      workDate,
      step: input.pattern[stepIdx]!,
    };
  });
}
