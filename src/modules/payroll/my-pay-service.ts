/**
 * Personal monthly "My Pay" domain service (Phase 10 completion).
 *
 * Strictly scoped to the employee linked to `actor.userId` inside
 * `actor.organizationId`. Reuses Phase 9's exact BigInt calculator, Phase 10's
 * immutable finalized statements, and the append-only payment ledger.
 */

import type { Prisma, PrismaClient, ProrationMethod } from "@prisma/client";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import {
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { utcToLocalIsoDate } from "../rosters/time";
import type { RoundingRule } from "../shared/vocabulary";
import {
  calculateEmployeePayPreview,
  dateRangesOverlap,
  type UnpaidLeaveDayInput,
} from "./calculator";
import type { SnapshotLineSerialized } from "./runs-service";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function monthBounds(periodKey: string): { periodStart: string; periodEnd: string } {
  const [yStr, mStr] = periodKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    periodStart: `${yStr}-${mStr}-01`,
    periodEnd: `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`,
  };
}

function shiftMonth(periodKey: string, delta: number): string {
  const [yStr, mStr] = periodKey.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(periodKey: string): string {
  const [yStr, mStr] = periodKey.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 1));
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

function parseLeaveCountedDates(
  raw: Prisma.JsonValue,
): Array<{ date: string; fractionHundredths: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ date: string; fractionHundredths: number }> = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      "date" in item &&
      typeof (item as { date: unknown }).date === "string"
    ) {
      const fraction =
        "fractionHundredths" in item &&
        typeof (item as { fractionHundredths: unknown }).fractionHundredths === "number"
          ? (item as { fractionHundredths: number }).fractionHundredths
          : "hundredths" in item &&
              typeof (item as { hundredths: unknown }).hundredths === "number"
            ? (item as { hundredths: number }).hundredths
            : 100;
      out.push({ date: (item as { date: string }).date, fractionHundredths: fraction });
    }
  }
  return out;
}

export interface MyPayPeriodOption {
  period: string;
  label: string;
  status: "FINAL" | "OPEN";
}

export interface MyPayOutstandingItem {
  id: string;
  kind: "UNRESOLVED_ATTENDANCE" | "MISSED_PUNCH" | "OVERTIME_PENDING" | "LOCATION_REVIEW" | "BREAK_CORRECTION" | "PENDING_LEAVE";
  workDate: string;
  title: string;
  detail: string;
  href: string;
}

export interface MyPayCorrectionNotice {
  id: string;
  correctionMode: "LATER_PERIOD_ADJUSTMENT" | "REOPENED_REVISION";
  status: string;
  targetPeriodLabel: string | null;
  amountMinor: string | null;
  currency: string | null;
  reason: string;
  createdAt: string;
}

export interface MyPayLine {
  key: string;
  category: "EARNED" | "ADJUSTMENT" | "ADVANCE_INFO" | "PAYMENT";
  entryType: string;
  label: string;
  amountMinor: string;
  currency: string;
  formula: string;
  explanation: string;
}

export type MyPayResponse =
  | {
      linked: false;
      organizationName: string;
      message: string;
      availablePeriods: [];
    }
  | {
      linked: true;
      organizationName: string;
      employee: {
        id: string;
        employeeCode: string;
        fullName: string;
        workplaceName: string;
        departmentName: string | null;
      };
      period: string;
      periodLabel: string;
      periodStart: string;
      periodEnd: string;
      availablePeriods: MyPayPeriodOption[];
      mode: "FINAL" | "ESTIMATED" | "UNAVAILABLE";
      headline: string;
      subtext: string;
      unavailableReason: string | null;
      calculatedAt: string;
      currency: string;
      rateSummary: string;
      eligibleDays: number;
      periodCalendarDays: number;
      regularMinutesTotal: number;
      approvedOvertimeMinutesTotal: number;
      paidLeaveHundredths: number;
      unpaidLeaveHundredths: number;
      statementId: string | null;
      revisionNumber: number | null;
      allRevisions: Array<{
        statementId: string;
        revisionNumber: number;
        isCurrent: boolean;
        netPayableMinor: string;
        closedAt: string;
      }>;
      totals: {
        earnedMinor: string;
        adjustmentsNetMinor: string;
        takeHomeMinor: string;
        paymentsRecordedMinor: string;
        stillOwedMinor: string;
        advancesIssuedInPeriodMinor: string;
        advanceRepaymentsMinor: string;
        advanceOutstandingMinor: string;
      } | null;
      lines: MyPayLine[];
      payments: Array<{
        id: string;
        effectiveDate: string;
        amountMinor: string;
        reference: string | null;
        description: string;
      }>;
      outstandingItems: MyPayOutstandingItem[];
      corrections: MyPayCorrectionNotice[];
    };

export async function getMyPayForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  requestedPeriod?: string | null,
): Promise<MyPayResponse> {
  const canView =
    hasPermission(actor.role, "payroll:statement:read:self") ||
    hasPermission(actor.role, "payroll:ledger:read:self");
  if (!canView) {
    throw new AppError("FORBIDDEN", "You do not have permission to view personal pay.");
  }

  if (requestedPeriod && !PERIOD_RE.test(requestedPeriod)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Period must use YYYY-MM format (for example, 2027-01).",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: actor.organizationId },
      select: { name: true, timezone: true, currency: true },
    });
    const orgName = org?.name ?? "Your organization";
    const timezone = org?.timezone ?? "Asia/Kolkata";
    const defaultCurrency = org?.currency ?? "INR";

    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      include: {
        primaryWorkplace: { select: { name: true } },
        department: { select: { name: true } },
      },
    });

    if (!employee) {
      return {
        linked: false,
        organizationName: orgName,
        message:
          "No employee profile is linked to your account in this business yet. Once an owner or admin links your login to your staff profile, your monthly pay estimates and finalized statements will appear here.",
        availablePeriods: [],
      };
    }

    const currentPeriod = utcToLocalIsoDate(new Date(), timezone).slice(0, 7);
    const selectedPeriod = requestedPeriod ?? currentPeriod;
    const { periodStart, periodEnd } = monthBounds(selectedPeriod);
    const pStart = parseIsoDate(periodStart);
    const pEnd = parseIsoDate(periodEnd);

    const [
      allStatements,
      allRates,
      dailyRecords,
      pendingReviews,
      leaveRequests,
      allLedger,
    ] = await Promise.all([
      tx.payrollStatement.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        include: {
          revision: { select: { isCurrent: true, closedAt: true } },
        },
        orderBy: [{ periodStart: "desc" }, { revisionNumber: "desc" }],
      }),
      tx.employeePayRate.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        orderBy: { effectiveFrom: "asc" },
      }),
      tx.attendanceDailyRecord.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          workDate: { gte: pStart, lte: pEnd },
        },
        orderBy: { workDate: "asc" },
      }),
      tx.attendanceReviewRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          status: "PENDING",
          workDate: { gte: pStart, lte: pEnd },
        },
        orderBy: { workDate: "asc" },
      }),
      tx.leaveRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          status: { in: ["APPROVED", "PENDING"] },
          startDate: { lte: pEnd },
          endDate: { gte: pStart },
        },
        include: { leaveType: { select: { name: true, isPaid: true } } },
        orderBy: { startDate: "asc" },
      }),
      tx.employeeFinancialLedgerEntry.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
        },
        orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
      }),
    ]);

    // Build selectable months (current month, prior 5 months, plus any period with statements or ledger activity)
    const closedPeriodKeys = new Set<string>();
    for (const s of allStatements) {
      closedPeriodKeys.add(toIsoDate(s.periodStart).slice(0, 7));
    }

    const periodSet = new Set<string>([selectedPeriod, currentPeriod]);
    for (let i = 1; i <= 5; i += 1) periodSet.add(shiftMonth(currentPeriod, -i));
    for (const k of closedPeriodKeys) periodSet.add(k);
    for (const e of allLedger) {
      if (e.periodStart) periodSet.add(toIsoDate(e.periodStart).slice(0, 7));
    }

    const availablePeriods: MyPayPeriodOption[] = [...periodSet]
      .sort((a, b) => b.localeCompare(a))
      .map((p) => ({
        period: p,
        label: formatMonthLabel(p),
        status: closedPeriodKeys.has(p) ? "FINAL" : "OPEN",
      }));

    // Payments scoped to selected period
    const periodPayments = allLedger.filter(
      (e) =>
        e.entryClass === "PAYMENT" &&
        ((e.periodStart &&
          e.periodEnd &&
          dateRangesOverlap(
            toIsoDate(e.periodStart),
            toIsoDate(e.periodEnd),
            periodStart,
            periodEnd,
          )) ||
          (!e.periodStart &&
            toIsoDate(e.effectiveDate) >= periodStart &&
            toIsoDate(e.effectiveDate) <= periodEnd)),
    );

    let paidTotalMinor = 0n;
    for (const p of periodPayments) {
      paidTotalMinor += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
    }

    // Cumulative advance balance (across all time)
    let totalAdvGiven = 0n;
    let totalAdvRepaid = 0n;
    for (const e of allLedger) {
      const mag = e.amountMinor < 0n ? -e.amountMinor : e.amountMinor;
      if (e.entryType === "ADVANCE_DISBURSED") totalAdvGiven += mag;
      if (e.entryType === "ADVANCE_REPAYMENT") totalAdvRepaid += mag;
    }
    const advanceOutstandingMinor =
      totalAdvGiven > totalAdvRepaid ? totalAdvGiven - totalAdvRepaid : 0n;

    // 1. Check for a finalized statement covering the selected month
    const matchingStatements = allStatements.filter(
      (s) =>
        toIsoDate(s.periodStart) <= periodEnd &&
        toIsoDate(s.periodEnd) >= periodStart,
    );
    const currentFinalStmt =
      matchingStatements.find((s) => s.revision.isCurrent) ??
      matchingStatements[0] ??
      null;

    if (currentFinalStmt) {
      // Load post-close corrections linked to this run/employee (preserving original statement!)
      const rawCorrections = await tx.payrollCorrection.findMany({
        where: {
          organizationId: actor.organizationId,
          payrollRunId: currentFinalStmt.payrollRunId,
          OR: [{ employeeId: employee.id }, { employeeId: null }],
        },
        orderBy: { createdAt: "desc" },
      });

      const corrections: MyPayCorrectionNotice[] = rawCorrections.map((c) => ({
        id: c.id,
        correctionMode: c.correctionMode,
        status: c.status,
        targetPeriodLabel: c.targetPeriodStart
          ? formatMonthLabel(toIsoDate(c.targetPeriodStart).slice(0, 7))
          : null,
        amountMinor: c.amountMinor?.toString() ?? null,
        currency: c.currency,
        reason: c.reason,
        createdAt: c.createdAt.toISOString(),
      }));

      // Include payments linked directly to the run ID even if paid in a later month
      const runPayments = allLedger.filter(
        (e) =>
          e.entryClass === "PAYMENT" &&
          (e.sourceId === currentFinalStmt.payrollRunId ||
            (e.periodStart &&
              e.periodEnd &&
              dateRangesOverlap(
                toIsoDate(e.periodStart),
                toIsoDate(e.periodEnd),
                toIsoDate(currentFinalStmt.periodStart),
                toIsoDate(currentFinalStmt.periodEnd),
              ))),
      );
      let finalPaidMinor = 0n;
      for (const p of runPayments) {
        finalPaidMinor += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
      }

      const lines = (currentFinalStmt.linesSnapshot as unknown as SnapshotLineSerialized[])
        .filter((l) => l.category !== "PAYMENT")
        .map((l) => ({
          key: l.key,
          category: l.category as MyPayLine["category"],
          entryType: l.entryType,
          label: l.label,
          amountMinor: l.amountMinor,
          currency: l.currency,
          formula: l.formula,
          explanation: l.explanation,
        }));

      return {
        linked: true,
        organizationName: orgName,
        employee: {
          id: employee.id,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          workplaceName: employee.primaryWorkplace.name,
          departmentName: employee.department?.name ?? null,
        },
        period: selectedPeriod,
        periodLabel: formatMonthLabel(selectedPeriod),
        periodStart: toIsoDate(currentFinalStmt.periodStart),
        periodEnd: toIsoDate(currentFinalStmt.periodEnd),
        availablePeriods,
        mode: "FINAL",
        headline: "Final take-home pay",
        subtext: `Locked in Revision ${currentFinalStmt.revisionNumber}. Later attendance or rate changes do not alter this closed figure.`,
        unavailableReason: null,
        calculatedAt: currentFinalStmt.revision.closedAt.toISOString(),
        currency: currentFinalStmt.currency,
        rateSummary: currentFinalStmt.rateSummary,
        eligibleDays: currentFinalStmt.eligibleDays,
        periodCalendarDays: currentFinalStmt.periodCalendarDays,
        regularMinutesTotal: currentFinalStmt.regularMinutesTotal,
        approvedOvertimeMinutesTotal: currentFinalStmt.approvedOvertimeMinutesTotal,
        paidLeaveHundredths: currentFinalStmt.paidLeaveHundredths,
        unpaidLeaveHundredths: currentFinalStmt.unpaidLeaveHundredths,
        statementId: currentFinalStmt.id,
        revisionNumber: currentFinalStmt.revisionNumber,
        allRevisions: matchingStatements.map((s) => ({
          statementId: s.id,
          revisionNumber: s.revisionNumber,
          isCurrent: s.revision.isCurrent,
          netPayableMinor: s.netPayableMinor.toString(),
          closedAt: s.revision.closedAt.toISOString(),
        })),
        totals: {
          earnedMinor: currentFinalStmt.earnedMinor.toString(),
          adjustmentsNetMinor: currentFinalStmt.adjustmentsNetMinor.toString(),
          takeHomeMinor: currentFinalStmt.netPayableMinor.toString(),
          paymentsRecordedMinor: finalPaidMinor.toString(),
          stillOwedMinor: (currentFinalStmt.netPayableMinor - finalPaidMinor).toString(),
          advancesIssuedInPeriodMinor: currentFinalStmt.advancesDisbursedMinor.toString(),
          advanceRepaymentsMinor: currentFinalStmt.advanceRepaymentsMinor.toString(),
          advanceOutstandingMinor: advanceOutstandingMinor.toString(),
        },
        lines,
        payments: runPayments.map((p) => ({
          id: p.id,
          effectiveDate: toIsoDate(p.effectiveDate),
          amountMinor: (p.amountMinor < 0n ? -p.amountMinor : p.amountMinor).toString(),
          reference: p.reference,
          description: p.description,
        })),
        outstandingItems: [],
        corrections,
      };
    }

    // 2. Open period — collect employee's own outstanding items (kept separate from estimate!)
    const outstandingItems: MyPayOutstandingItem[] = [];
    for (const att of dailyRecords) {
      if (att.isIncomplete || att.status !== "FINAL") {
        outstandingItems.push({
          id: `att-${att.id}`,
          kind: "UNRESOLVED_ATTENDANCE",
          workDate: toIsoDate(att.workDate),
          title: `Unfinished attendance on ${toIsoDate(att.workDate)}`,
          detail: "Not included in your estimate yet until your manager finalizes this day.",
          href: "/attendance",
        });
      }
    }
    for (const req of pendingReviews) {
      const kind: MyPayOutstandingItem["kind"] =
        req.requestType === "OVERTIME_APPROVAL"
          ? "OVERTIME_PENDING"
          : req.requestType === "LOCATION_REVIEW"
            ? "LOCATION_REVIEW"
            : req.requestType === "BREAK_CORRECTION"
              ? "BREAK_CORRECTION"
              : "MISSED_PUNCH";
      const label =
        kind === "OVERTIME_PENDING"
          ? `Overtime waiting for approval${req.requestedMinutes ? ` (${req.requestedMinutes} min)` : ""}`
          : kind === "LOCATION_REVIEW"
            ? "Check-in location under review"
            : kind === "BREAK_CORRECTION"
              ? "Break correction under review"
              : "Missed punch under review";
      outstandingItems.push({
        id: `req-${req.id}`,
        kind,
        workDate: toIsoDate(req.workDate),
        title: label,
        detail: req.employeeNote,
        href: "/attendance",
      });
    }
    for (const lr of leaveRequests) {
      if (lr.status === "PENDING") {
        outstandingItems.push({
          id: `lv-${lr.id}`,
          kind: "PENDING_LEAVE",
          workDate: toIsoDate(lr.startDate),
          title: `${lr.leaveType.name} awaiting approval`,
          detail: `${toIsoDate(lr.startDate)} to ${toIsoDate(lr.endDate)} — not applied to your estimate until approved.`,
          href: "/leave",
        });
      }
    }

    // Check active pay rates covering this month
    const activeRates = allRates.filter((r) =>
      dateRangesOverlap(
        toIsoDate(r.effectiveFrom),
        r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
        periodStart,
        periodEnd,
      ),
    );

    let hasOverlap = false;
    for (let i = 0; i < activeRates.length; i += 1) {
      for (let j = i + 1; j < activeRates.length; j += 1) {
        const a = activeRates[i]!;
        const b = activeRates[j]!;
        if (
          dateRangesOverlap(
            toIsoDate(a.effectiveFrom),
            a.effectiveTo ? toIsoDate(a.effectiveTo) : null,
            toIsoDate(b.effectiveFrom),
            b.effectiveTo ? toIsoDate(b.effectiveTo) : null,
          )
        ) {
          hasOverlap = true;
        }
      }
    }

    if (activeRates.length === 0 || hasOverlap) {
      return {
        linked: true,
        organizationName: orgName,
        employee: {
          id: employee.id,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          workplaceName: employee.primaryWorkplace.name,
          departmentName: employee.department?.name ?? null,
        },
        period: selectedPeriod,
        periodLabel: formatMonthLabel(selectedPeriod),
        periodStart,
        periodEnd,
        availablePeriods,
        mode: "UNAVAILABLE",
        headline: "Estimate unavailable",
        subtext:
          "We can't show a reliable estimate until your pay rate setup is complete.",
        unavailableReason: hasOverlap
          ? "Two pay rates overlap in this month. Ask your owner or HR admin to fix the effective dates."
          : `No salary or hourly rate has been set up for ${formatMonthLabel(selectedPeriod)} yet. Ask your owner or HR admin to add your rate.`,
        calculatedAt: new Date().toISOString(),
        currency: defaultCurrency,
        rateSummary: hasOverlap ? "Conflicting rates" : "No rate set",
        eligibleDays: 0,
        periodCalendarDays: Number(periodEnd.slice(8, 10)),
        regularMinutesTotal: 0,
        approvedOvertimeMinutesTotal: 0,
        paidLeaveHundredths: 0,
        unpaidLeaveHundredths: 0,
        statementId: null,
        revisionNumber: null,
        allRevisions: [],
        totals: null,
        lines: [],
        payments: periodPayments.map((p) => ({
          id: p.id,
          effectiveDate: toIsoDate(p.effectiveDate),
          amountMinor: (p.amountMinor < 0n ? -p.amountMinor : p.amountMinor).toString(),
          reference: p.reference,
          description: p.description,
        })),
        outstandingItems,
        corrections: [],
      };
    }

    // Paid & unpaid approved leave in this period
    let paidLeaveHundredths = 0;
    const unpaidLeaveDays: UnpaidLeaveDayInput[] = [];
    for (const lr of leaveRequests) {
      if (lr.status !== "APPROVED") continue;
      for (const cd of parseLeaveCountedDates(lr.countedDates)) {
        if (cd.date >= periodStart && cd.date <= periodEnd) {
          if (lr.leaveType.isPaid) {
            paidLeaveHundredths += cd.fractionHundredths;
          } else {
            unpaidLeaveDays.push({
              date: cd.date,
              fractionHundredths: cd.fractionHundredths,
              leaveRequestId: lr.id,
              leaveTypeName: lr.leaveType.name,
            });
          }
        }
      }
    }

    const periodLedgerEntries = allLedger.filter((e) => {
      if (e.periodStart && e.periodEnd) {
        return dateRangesOverlap(
          toIsoDate(e.periodStart),
          toIsoDate(e.periodEnd),
          periodStart,
          periodEnd,
        );
      }
      const eff = toIsoDate(e.effectiveDate);
      return eff >= periodStart && eff <= periodEnd;
    });

    const calc = calculateEmployeePayPreview({
      employeeId: employee.id,
      currency: defaultCurrency,
      periodStart,
      periodEnd,
      joinDate: toIsoDate(employee.joinDate),
      exitDate: employee.exitDate ? toIsoDate(employee.exitDate) : null,
      rates: allRates.map((r) => ({
        id: r.id,
        rateType: r.rateType as "MONTHLY" | "HOURLY",
        amountMinor: r.amountMinor,
        currency: r.currency,
        overtimeMultiplierBps: r.overtimeMultiplierBps,
        standardDailyMinutes: r.standardDailyMinutes,
        prorationMethod: r.prorationMethod as ProrationMethod,
        roundingRule: r.roundingRule as RoundingRule,
        effectiveFrom: toIsoDate(r.effectiveFrom),
        effectiveTo: r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
      })),
      attendanceRecords: dailyRecords.map((d) => ({
        workDate: toIsoDate(d.workDate),
        status: d.status,
        isIncomplete: d.isIncomplete,
        payableRegularMinutes: d.payableRegularMinutes,
        payableOvertimeMinutes: d.payableOvertimeMinutes,
        sourceId: d.id,
      })),
      unpaidLeaveDays,
      periodLedgerEntries: periodLedgerEntries.map((e) => ({
        id: e.id,
        entryClass: e.entryClass,
        entryType: e.entryType,
        amountMinor: e.amountMinor,
        currency: e.currency,
        effectiveDate: toIsoDate(e.effectiveDate),
        periodStart: e.periodStart ? toIsoDate(e.periodStart) : null,
        periodEnd: e.periodEnd ? toIsoDate(e.periodEnd) : null,
        description: e.description,
        reference: e.reference,
      })),
      allAdvanceEntries: allLedger
        .filter(
          (e) =>
            e.entryType === "ADVANCE_DISBURSED" ||
            e.entryType === "ADVANCE_REPAYMENT",
        )
        .map((e) => ({
          id: e.id,
          entryClass: e.entryClass,
          entryType: e.entryType,
          amountMinor: e.amountMinor,
          currency: e.currency,
          effectiveDate: toIsoDate(e.effectiveDate),
          periodStart: e.periodStart ? toIsoDate(e.periodStart) : null,
          periodEnd: e.periodEnd ? toIsoDate(e.periodEnd) : null,
          description: e.description,
          reference: e.reference,
        })),
    });

    const rateSummary =
      activeRates.length > 1
        ? `${activeRates.length} rates (mid-month change)`
        : activeRates[0]!.rateType === "MONTHLY"
          ? "Monthly salary"
          : "Hourly rate";

    // Filter out PAYMENT lines from breakdown since payments are shown in their own dedicated section (no double display!)
    const lines: MyPayLine[] = calc.lines
      .filter((l) => l.category !== "PAYMENT")
      .map((l) => ({
        key: l.key,
        category: l.category,
        entryType: l.entryType,
        label: l.label,
        amountMinor: l.amountMinor.toString(),
        currency: l.currency,
        formula: l.formula,
        explanation: l.explanation,
      }));

    return {
      linked: true,
      organizationName: orgName,
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        workplaceName: employee.primaryWorkplace.name,
        departmentName: employee.department?.name ?? null,
      },
      period: selectedPeriod,
      periodLabel: formatMonthLabel(selectedPeriod),
      periodStart,
      periodEnd,
      availablePeriods,
      mode: "ESTIMATED",
      headline: "Estimated take-home pay",
      subtext:
        "This period is still open. Approved attendance fixes, overtime, leave, or adjustments can change this estimate until payroll is closed.",
      unavailableReason: null,
      calculatedAt: new Date().toISOString(),
      currency: calc.currency,
      rateSummary,
      eligibleDays: calc.eligibleDays,
      periodCalendarDays: calc.periodCalendarDays,
      regularMinutesTotal: calc.regularMinutesTotal,
      approvedOvertimeMinutesTotal: calc.approvedOvertimeMinutesTotal,
      paidLeaveHundredths,
      unpaidLeaveHundredths: calc.unpaidLeaveHundredths,
      statementId: null,
      revisionNumber: null,
      allRevisions: [],
      totals: {
        earnedMinor: calc.totals.earnedMinor.toString(),
        adjustmentsNetMinor: calc.totals.adjustmentsNetMinor.toString(),
        takeHomeMinor: calc.totals.netPayableMinor.toString(),
        paymentsRecordedMinor: paidTotalMinor.toString(),
        stillOwedMinor: (calc.totals.netPayableMinor - paidTotalMinor).toString(),
        advancesIssuedInPeriodMinor: calc.totals.advancesDisbursedInPeriodMinor.toString(),
        advanceRepaymentsMinor: calc.totals.advanceRepaymentsMinor.toString(),
        advanceOutstandingMinor: advanceOutstandingMinor.toString(),
      },
      lines,
      payments: periodPayments.map((p) => ({
        id: p.id,
        effectiveDate: toIsoDate(p.effectiveDate),
        amountMinor: (p.amountMinor < 0n ? -p.amountMinor : p.amountMinor).toString(),
        reference: p.reference,
        description: p.description,
      })),
      outstandingItems,
      corrections: [],
    };
  });
}
