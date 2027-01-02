/**
 * Phase 10 domain service: payroll period runs, discrepancy detection,
 * stale-input fingerprinting, explicit review/approve/close transitions,
 * immutable versioned snapshots & statements, payment reconciliation,
 * and controlled post-close corrections.
 *
 * All monetary math reuses Phase 9's exact BigInt calculator.
 */

import { createHash, randomUUID } from "node:crypto";
import type {
  FinancialEntryType,
  PayrollRunStatus,
  Prisma,
  PrismaClient,
  ProrationMethod,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { requireCapability } from "../organizations/capabilities";
import type { RoundingRule } from "../shared/vocabulary";
import {
  calculateEmployeePayPreview,
  dateRangesOverlap,
  type PayPreviewLine,
  type UnpaidLeaveDayInput,
} from "./calculator";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function parsePositiveAmountMinor(value: string | number | bigint): bigint {
  let out: bigint;
  if (typeof value === "bigint") out = value;
  else if (typeof value === "number") {
    if (!Number.isInteger(value)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Monetary amounts must be integer minor units.",
      );
    }
    out = BigInt(value);
  } else {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Monetary amounts must be positive integer minor units.",
      );
    }
    out = BigInt(trimmed);
  }
  if (out <= 0n) {
    throw new AppError("VALIDATION_ERROR", "Amount must be greater than zero.");
  }
  return out;
}

export type DiscrepancySeverity = "BLOCKER" | "WARNING";

export interface PayrollDiscrepancy {
  code:
    | "MISSING_PAY_RATE"
    | "OVERLAPPING_PAY_RATES"
    | "UNRESOLVED_ATTENDANCE"
    | "PENDING_ATTENDANCE_REVIEW"
    | "UNAPPROVED_OVERTIME"
    | "UNAPPROVED_OT_NO_REQUEST"
    | "PENDING_LEAVE_REQUEST"
    | "ZERO_FINALIZED_HOURS_HOURLY"
    | "STALE_INPUTS";
  severity: DiscrepancySeverity;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workDate: string | null;
  message: string;
  nextAction: string;
  href: string;
}

export interface SnapshotLineSerialized {
  key: string;
  category: string;
  entryType: string;
  label: string;
  amountMinor: string;
  currency: string;
  formula: string;
  explanation: string;
  sourceIds: string[];
  roundingRule: string | null;
}

export interface EmployeeSnapshotDraft {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workplaceId: string;
  workplaceName: string;
  departmentName: string | null;
  currency: string;
  periodStart: string;
  periodEnd: string;
  rateSummary: string;
  periodCalendarDays: number;
  eligibleDays: number;
  regularMinutesTotal: number;
  approvedOvertimeMinutesTotal: number;
  paidLeaveHundredths: number;
  unpaidLeaveHundredths: number;
  earnedMinor: string;
  adjustmentsNetMinor: string;
  additionsMinor: string;
  deductionsMinor: string;
  advanceRepaymentsMinor: string;
  advancesDisbursedMinor: string;
  advanceOutstandingMinor: string;
  netPayableMinor: string;
  paymentsMinor: string;
  remainingDuesMinor: string;
  lines: SnapshotLineSerialized[];
  ratesUsed: Array<{
    id: string;
    rateType: string;
    amountMinor: string;
    currency: string;
    overtimeMultiplierBps: number;
    standardDailyMinutes: number;
    prorationMethod: string;
    roundingRule: string;
    effectiveFrom: string;
    effectiveTo: string | null;
  }>;
  inputsTrace: {
    attendanceRecordIds: string[];
    unresolvedAttendanceIds: string[];
    leaveRequestIds: string[];
    ledgerEntryIds: string[];
    policyVersionIds: string[];
  };
}

export interface ComputedRunSnapshot {
  periodStart: string;
  periodEnd: string;
  timezone: string;
  currency: string;
  roundingRule: string;
  workplaceId: string | null;
  scopeLabel: string;
  inputFingerprint: string;
  employeeCount: number;
  blockerCount: number;
  warningCount: number;
  totals: {
    earnedMinor: string;
    adjustmentsNetMinor: string;
    netPayableMinor: string;
    paymentsMinor: string;
    advanceOutstandingMinor: string;
    remainingDuesMinor: string;
  };
  discrepancies: PayrollDiscrepancy[];
  employees: EmployeeSnapshotDraft[];
  policyRefs: Array<{
    id: string;
    name: string;
    scopeType: string;
    version: number;
    effectiveFrom: string;
  }>;
}

export const createPayrollRunSchema = z.object({
  label: z.string().trim().min(2).max(120).optional(),
  periodStart: z.string().regex(ISO_DATE_RE),
  periodEnd: z.string().regex(ISO_DATE_RE),
  workplaceId: z.string().uuid().nullable().optional(),
});

export const transitionNoteSchema = z.object({
  notes: z.string().trim().max(400).optional(),
});

export const reopenRunSchema = z.object({
  reason: z.string().trim().min(5).max(400),
});

export const recordPaymentSchema = z.object({
  employeeId: z.string().uuid(),
  entryType: z
    .enum(["PARTIAL_PAYMENT", "SALARY_SETTLEMENT"])
    .default("PARTIAL_PAYMENT"),
  amountMinor: z.union([z.string(), z.number().int(), z.bigint()]),
  effectiveDate: z.string().regex(ISO_DATE_RE),
  reference: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(240).optional(),
  idempotencyKey: z.string().trim().min(4).max(160),
});

export const laterPeriodCorrectionSchema = z.object({
  employeeId: z.string().uuid(),
  entryType: z.enum([
    "ALLOWANCE",
    "INCENTIVE",
    "DEDUCTION",
    "REIMBURSEMENT",
  ]),
  amountMinor: z.union([z.string(), z.number().int(), z.bigint()]),
  effectiveDate: z.string().regex(ISO_DATE_RE),
  targetPeriodStart: z.string().regex(ISO_DATE_RE),
  targetPeriodEnd: z.string().regex(ISO_DATE_RE),
  reason: z.string().trim().min(5).max(400),
  reference: z.string().trim().max(120).optional(),
  idempotencyKey: z.string().trim().min(4).max(160),
});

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
        typeof (item as { fractionHundredths: unknown }).fractionHundredths ===
          "number"
          ? (item as { fractionHundredths: number }).fractionHundredths
          : "hundredths" in item &&
              typeof (item as { hundredths: unknown }).hundredths === "number"
            ? (item as { hundredths: number }).hundredths
            : 100;
      out.push({
        date: (item as { date: string }).date,
        fractionHundredths: fraction,
      });
    }
  }
  return out;
}

function serializeLines(lines: PayPreviewLine[]): SnapshotLineSerialized[] {
  return lines.map((l) => ({
    key: l.key,
    category: l.category,
    entryType: l.entryType,
    label: l.label,
    amountMinor: l.amountMinor.toString(),
    currency: l.currency,
    formula: l.formula,
    explanation: l.explanation,
    sourceIds: l.sourceIds,
    roundingRule: l.roundingRule,
  }));
}

function sha256Canonical(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

function scopeMatches(
  existingWp: string | null,
  newWp: string | null,
): boolean {
  if (existingWp === null || newWp === null) return true;
  return existingWp === newWp;
}

async function acquireRunLockTx(
  tx: Prisma.TransactionClient,
  orgId: string,
  runId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:payroll-run:${runId}`}))`;
}

/**
 * Computes the complete payroll snapshot, discrepancies, input traces,
 * and SHA-256 calculation fingerprint (excluding PAYMENT rows so recording
 * a partial payment never invalidates an approved wage calculation).
 */
export async function computeRunSnapshotTx(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    periodStart: string;
    periodEnd: string;
    workplaceId: string | null;
  },
): Promise<ComputedRunSnapshot> {
  const pStart = parseIsoDate(params.periodStart);
  const pEnd = parseIsoDate(params.periodEnd);

  const [
    org,
    workplace,
    employees,
    rates,
    dailyRecords,
    pendingReviews,
    leaveRequests,
    ledgerEntries,
    publishedPolicies,
  ] = await Promise.all([
    tx.organization.findUnique({
      where: { id: params.organizationId },
      select: { timezone: true, currency: true, roundingRule: true },
    }),
    params.workplaceId
      ? tx.workplace.findUnique({
          where: {
            organizationId_id: {
              organizationId: params.organizationId,
              id: params.workplaceId,
            },
          },
          select: { id: true, name: true, timezone: true },
        })
      : Promise.resolve(null),
    tx.employee.findMany({
      where: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        ...(params.workplaceId ? { primaryWorkplaceId: params.workplaceId } : {}),
        joinDate: { lte: pEnd },
        OR: [{ exitDate: null }, { exitDate: { gte: pStart } }],
      },
      include: {
        primaryWorkplace: { select: { id: true, name: true } },
        department: { select: { name: true } },
      },
      orderBy: [{ employeeCode: "asc" }, { fullName: "asc" }],
    }),
    tx.employeePayRate.findMany({
      where: { organizationId: params.organizationId },
      orderBy: [{ employeeId: "asc" }, { effectiveFrom: "asc" }],
    }),
    tx.attendanceDailyRecord.findMany({
      where: {
        organizationId: params.organizationId,
        workDate: { gte: pStart, lte: pEnd },
      },
      orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
    }),
    tx.attendanceReviewRequest.findMany({
      where: {
        organizationId: params.organizationId,
        status: "PENDING",
        workDate: { gte: pStart, lte: pEnd },
      },
      orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
    }),
    tx.leaveRequest.findMany({
      where: {
        organizationId: params.organizationId,
        status: { in: ["APPROVED", "PENDING"] },
        startDate: { lte: pEnd },
        endDate: { gte: pStart },
      },
      include: { leaveType: { select: { name: true, isPaid: true } } },
      orderBy: [{ employeeId: "asc" }, { startDate: "asc" }],
    }),
    tx.employeeFinancialLedgerEntry.findMany({
      where: { organizationId: params.organizationId },
      orderBy: [{ employeeId: "asc" }, { effectiveDate: "asc" }, { createdAt: "asc" }],
    }),
    tx.policyVersion.findMany({
      where: {
        organizationId: params.organizationId,
        status: "PUBLISHED",
        effectiveFrom: { lte: pEnd },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: pStart } }],
      },
      select: {
        id: true,
        name: true,
        scopeType: true,
        version: true,
        effectiveFrom: true,
      },
      orderBy: [{ domain: "asc" }, { effectiveFrom: "desc" }],
    }),
  ]);

  const currency = org?.currency ?? "INR";
  const timezone = workplace?.timezone ?? org?.timezone ?? "Asia/Kolkata";
  const roundingRule = (org?.roundingRule ?? "HALF_UP") as RoundingRule;
  const scopeLabel = workplace ? workplace.name : "All branches";

  const discrepancies: PayrollDiscrepancy[] = [];
  const empSnapshots: EmployeeSnapshotDraft[] = [];

  let totalEarned = 0n;
  let totalAdj = 0n;
  let totalNet = 0n;
  let totalPay = 0n;
  let totalAdvOut = 0n;
  let totalDues = 0n;

  // Canonical payload driving the calculation fingerprint (excludes PAYMENT rows).
  const fingerprintParts: unknown[] = [
    {
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      workplaceId: params.workplaceId,
      currency,
      roundingRule,
      policies: publishedPolicies.map((p) => `${p.id}:v${p.version}`),
    },
  ];

  for (const emp of employees) {
    const empRatesRaw = rates.filter((r) => r.employeeId === emp.id);
    const activeRatesInPeriod = empRatesRaw.filter((r) =>
      dateRangesOverlap(
        toIsoDate(r.effectiveFrom),
        r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
        params.periodStart,
        params.periodEnd,
      ),
    );

    const empAttRaw = dailyRecords.filter((d) => d.employeeId === emp.id);
    const empPendingRevs = pendingReviews.filter((r) => r.employeeId === emp.id);
    const empLeaves = leaveRequests.filter((l) => l.employeeId === emp.id);
    const empAllLedger = ledgerEntries.filter((e) => e.employeeId === emp.id);

    const empPeriodLedger = empAllLedger.filter((e) => {
      if (e.periodStart && e.periodEnd) {
        return dateRangesOverlap(
          toIsoDate(e.periodStart),
          toIsoDate(e.periodEnd),
          params.periodStart,
          params.periodEnd,
        );
      }
      const eff = toIsoDate(e.effectiveDate);
      return eff >= params.periodStart && eff <= params.periodEnd;
    });

    // Discrepancy 1: Missing pay rate covering the period
    if (activeRatesInPeriod.length === 0) {
      discrepancies.push({
        code: "MISSING_PAY_RATE",
        severity: "BLOCKER",
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        workDate: null,
        message: `${emp.fullName} has no active salary or hourly rate for ${params.periodStart} to ${params.periodEnd}.`,
        nextAction: "Add an effective-dated pay rate on the Pay rates tab.",
        href: "/payroll?tab=rates",
      });
    }

    // Discrepancy 2: Overlapping pay rates inside the period
    for (let i = 0; i < activeRatesInPeriod.length; i += 1) {
      for (let j = i + 1; j < activeRatesInPeriod.length; j += 1) {
        const a = activeRatesInPeriod[i]!;
        const b = activeRatesInPeriod[j]!;
        if (
          dateRangesOverlap(
            toIsoDate(a.effectiveFrom),
            a.effectiveTo ? toIsoDate(a.effectiveTo) : null,
            toIsoDate(b.effectiveFrom),
            b.effectiveTo ? toIsoDate(b.effectiveTo) : null,
          )
        ) {
          discrepancies.push({
            code: "OVERLAPPING_PAY_RATES",
            severity: "BLOCKER",
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            workDate: toIsoDate(b.effectiveFrom),
            message: `${emp.fullName} has overlapping pay rates starting ${toIsoDate(a.effectiveFrom)} and ${toIsoDate(b.effectiveFrom)}.`,
            nextAction: "Close the earlier rate end date before approving payroll.",
            href: "/payroll?tab=rates",
          });
        }
      }
    }

    // Discrepancy 3: Unresolved/incomplete attendance days (NEVER treated silently as 0 pay)
    const unresolvedAttendanceIds: string[] = [];
    for (const att of empAttRaw) {
      const workDate = toIsoDate(att.workDate);
      if (att.isIncomplete || att.status !== "FINAL") {
        unresolvedAttendanceIds.push(att.id);
        discrepancies.push({
          code: "UNRESOLVED_ATTENDANCE",
          severity: "BLOCKER",
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          workDate,
          message: `Unresolved attendance on ${workDate} (${att.status}${att.isIncomplete ? ", incomplete" : ""}) — not counted as finalized zero pay.`,
          nextAction: "Open Reviews to fix the missed punch, break, or exception.",
          href: "/attendance/review",
        });
      }

      // Discrepancy 4: Unapproved overtime warning vs pending OT blocker
      if (att.potentialOvertimeMinutes > 0 && att.approvedOvertimeMinutes === 0) {
        const hasPendingOt = empPendingRevs.some(
          (r) =>
            r.requestType === "OVERTIME_APPROVAL" &&
            toIsoDate(r.workDate) === workDate,
        );
        if (!hasPendingOt) {
          discrepancies.push({
            code: "UNAPPROVED_OT_NO_REQUEST",
            severity: "WARNING",
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            workDate,
            message: `${att.potentialOvertimeMinutes} min extra time on ${workDate} has no overtime approval yet (currently paid as 0 min OT).`,
            nextAction: "Approve overtime if owed, or proceed if unpaid extra time is intended.",
            href: "/attendance/review",
          });
        }
      }
    }

    // Discrepancy 5: Pending attendance review requests (including pending OT approvals)
    for (const req of empPendingRevs) {
      const isOt = req.requestType === "OVERTIME_APPROVAL";
      discrepancies.push({
        code: isOt ? "UNAPPROVED_OVERTIME" : "PENDING_ATTENDANCE_REVIEW",
        severity: "BLOCKER",
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        workDate: toIsoDate(req.workDate),
        message: isOt
          ? `Pending overtime approval request on ${toIsoDate(req.workDate)}${req.requestedMinutes ? ` (${req.requestedMinutes} min)` : ""}.`
          : `Pending ${req.requestType.toLowerCase().replaceAll("_", " ")} request on ${toIsoDate(req.workDate)}.`,
        nextAction: "Approve or decline this request in Reviews before closing payroll.",
        href: "/attendance/review",
      });
    }

    // Discrepancy 6: Pending leave requests overlapping the period
    let paidLeaveHundredths = 0;
    const unpaidLeaveDays: UnpaidLeaveDayInput[] = [];
    for (const lr of empLeaves) {
      if (lr.status === "PENDING") {
        discrepancies.push({
          code: "PENDING_LEAVE_REQUEST",
          severity: "WARNING",
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          workDate: toIsoDate(lr.startDate),
          message: `Pending ${lr.leaveType.name} request (${toIsoDate(lr.startDate)} to ${toIsoDate(lr.endDate)}) awaiting manager decision.`,
          nextAction: "Approve or decline in Leave Approvals before closing if it should affect this period.",
          href: "/leave",
        });
        continue;
      }

      for (const cd of parseLeaveCountedDates(lr.countedDates)) {
        if (cd.date >= params.periodStart && cd.date <= params.periodEnd) {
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

    // Warning for hourly employee with no finalized hours
    const isHourlyOnly =
      activeRatesInPeriod.length > 0 &&
      activeRatesInPeriod.every((r) => r.rateType === "HOURLY");
    const finalizedCount = empAttRaw.filter(
      (d) => !d.isIncomplete && d.status === "FINAL",
    ).length;
    if (isHourlyOnly && finalizedCount === 0) {
      discrepancies.push({
        code: "ZERO_FINALIZED_HOURS_HOURLY",
        severity: "WARNING",
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        workDate: null,
        message: `${emp.fullName} is on an hourly rate with zero finalized shifts in this period.`,
        nextAction: "Verify attendance records if this employee worked during the period.",
        href: "/attendance/review",
      });
    }

    // Build Phase 9 calculator inputs
    const calc = calculateEmployeePayPreview({
      employeeId: emp.id,
      currency,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      joinDate: toIsoDate(emp.joinDate),
      exitDate: emp.exitDate ? toIsoDate(emp.exitDate) : null,
      rates: empRatesRaw.map((r) => ({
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
      attendanceRecords: empAttRaw.map((d) => ({
        workDate: toIsoDate(d.workDate),
        status: d.status,
        isIncomplete: d.isIncomplete,
        payableRegularMinutes: d.payableRegularMinutes,
        payableOvertimeMinutes: d.payableOvertimeMinutes,
        sourceId: d.id,
      })),
      unpaidLeaveDays,
      periodLedgerEntries: empPeriodLedger.map((e) => ({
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
      allAdvanceEntries: empAllLedger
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
      activeRatesInPeriod.length === 0
        ? "Missing pay rate"
        : activeRatesInPeriod.length > 1
          ? `${activeRatesInPeriod.length} rates (mid-period change)`
          : activeRatesInPeriod[0]!.rateType === "MONTHLY"
            ? "Monthly salary"
            : "Hourly rate";

    empSnapshots.push({
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      workplaceId: emp.primaryWorkplace.id,
      workplaceName: emp.primaryWorkplace.name,
      departmentName: emp.department?.name ?? null,
      currency: calc.currency,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      rateSummary,
      periodCalendarDays: calc.periodCalendarDays,
      eligibleDays: calc.eligibleDays,
      regularMinutesTotal: calc.regularMinutesTotal,
      approvedOvertimeMinutesTotal: calc.approvedOvertimeMinutesTotal,
      paidLeaveHundredths,
      unpaidLeaveHundredths: calc.unpaidLeaveHundredths,
      earnedMinor: calc.totals.earnedMinor.toString(),
      adjustmentsNetMinor: calc.totals.adjustmentsNetMinor.toString(),
      additionsMinor: calc.totals.additionsMinor.toString(),
      deductionsMinor: calc.totals.deductionsMinor.toString(),
      advanceRepaymentsMinor: calc.totals.advanceRepaymentsMinor.toString(),
      advancesDisbursedMinor: calc.totals.advancesDisbursedInPeriodMinor.toString(),
      advanceOutstandingMinor: calc.totals.advanceOutstandingMinor.toString(),
      netPayableMinor: calc.totals.netPayableMinor.toString(),
      paymentsMinor: calc.totals.paymentsMinor.toString(),
      remainingDuesMinor: calc.totals.remainingDuesMinor.toString(),
      lines: serializeLines(calc.lines),
      ratesUsed: activeRatesInPeriod.map((r) => ({
        id: r.id,
        rateType: r.rateType,
        amountMinor: r.amountMinor.toString(),
        currency: r.currency,
        overtimeMultiplierBps: r.overtimeMultiplierBps,
        standardDailyMinutes: r.standardDailyMinutes,
        prorationMethod: r.prorationMethod,
        roundingRule: r.roundingRule,
        effectiveFrom: toIsoDate(r.effectiveFrom),
        effectiveTo: r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
      })),
      inputsTrace: {
        attendanceRecordIds: empAttRaw.map((a) => a.id),
        unresolvedAttendanceIds,
        leaveRequestIds: empLeaves
          .filter((l) => l.status === "APPROVED")
          .map((l) => l.id),
        ledgerEntryIds: empPeriodLedger
          .filter((e) => e.entryClass !== "PAYMENT")
          .map((e) => e.id),
        policyVersionIds: publishedPolicies.map((p) => p.id),
      },
    });

    totalEarned += calc.totals.earnedMinor;
    totalAdj += calc.totals.adjustmentsNetMinor;
    totalNet += calc.totals.netPayableMinor;
    totalPay += calc.totals.paymentsMinor;
    totalAdvOut += calc.totals.advanceOutstandingMinor;
    totalDues += calc.totals.remainingDuesMinor;

    // Add deterministic non-payment source inputs to fingerprint
    fingerprintParts.push({
      empId: emp.id,
      joinDate: toIsoDate(emp.joinDate),
      exitDate: emp.exitDate ? toIsoDate(emp.exitDate) : null,
      rates: empRatesRaw.map((r) => [
        r.id,
        r.rateType,
        r.amountMinor.toString(),
        r.overtimeMultiplierBps,
        r.prorationMethod,
        r.roundingRule,
        toIsoDate(r.effectiveFrom),
        r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
      ]),
      attendance: empAttRaw.map((d) => [
        d.id,
        toIsoDate(d.workDate),
        d.status,
        d.isIncomplete,
        d.payableRegularMinutes,
        d.payableOvertimeMinutes,
        d.approvedOvertimeMinutes,
      ]),
      pendingReviews: empPendingRevs.map((r) => [
        r.id,
        r.requestType,
        toIsoDate(r.workDate),
        r.requestedMinutes ?? 0,
      ]),
      leaves: empLeaves.map((l) => [
        l.id,
        l.status,
        l.leaveType.isPaid,
        l.totalHundredths,
        l.countedDates,
      ]),
      nonPaymentLedger: empPeriodLedger
        .filter((e) => e.entryClass !== "PAYMENT")
        .map((e) => [e.id, e.entryType, e.amountMinor.toString(), toIsoDate(e.effectiveDate)]),
      allAdvances: empAllLedger
        .filter(
          (e) =>
            e.entryType === "ADVANCE_DISBURSED" ||
            e.entryType === "ADVANCE_REPAYMENT",
        )
        .map((e) => [e.id, e.entryType, e.amountMinor.toString()]),
    });
  }

  const blockerCount = discrepancies.filter((d) => d.severity === "BLOCKER").length;
  const warningCount = discrepancies.filter((d) => d.severity === "WARNING").length;

  return {
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    timezone,
    currency,
    roundingRule,
    workplaceId: params.workplaceId,
    scopeLabel,
    inputFingerprint: sha256Canonical(fingerprintParts),
    employeeCount: empSnapshots.length,
    blockerCount,
    warningCount,
    totals: {
      earnedMinor: totalEarned.toString(),
      adjustmentsNetMinor: totalAdj.toString(),
      netPayableMinor: totalNet.toString(),
      paymentsMinor: totalPay.toString(),
      advanceOutstandingMinor: totalAdvOut.toString(),
      remainingDuesMinor: totalDues.toString(),
    },
    discrepancies,
    employees: empSnapshots,
    policyRefs: publishedPolicies.map((p) => ({
      id: p.id,
      name: p.name,
      scopeType: p.scopeType,
      version: p.version,
      effectiveFrom: toIsoDate(p.effectiveFrom),
    })),
  };
}

function serializeRunSummary(r: {
  id: string;
  workplaceId: string | null;
  label: string;
  periodStart: Date;
  periodEnd: Date;
  timezone: string;
  currency: string;
  roundingRule: string;
  status: PayrollRunStatus;
  activeRevisionNumber: number;
  inputFingerprint: string;
  reviewedFingerprint: string | null;
  employeeCount: number;
  blockerCount: number;
  warningCount: number;
  totalEarnedMinor: bigint;
  totalAdjustmentsNetMinor: bigint;
  totalNetPayableMinor: bigint;
  totalPaymentsMinor: bigint;
  totalAdvanceOutstandingMinor: bigint;
  totalRemainingDuesMinor: bigint;
  reviewedAt: Date | null;
  reviewNotes: string | null;
  approvedAt: Date | null;
  approvalNotes: string | null;
  closedAt: Date | null;
  closeNotes: string | null;
  reopenedAt: Date | null;
  reopenReason: string | null;
  createdAt: Date;
  workplace?: { name: string } | null;
  reviewedBy?: { displayName: string } | null;
  approvedBy?: { displayName: string } | null;
  closedBy?: { displayName: string } | null;
  reopenedBy?: { displayName: string } | null;
}) {
  return {
    id: r.id,
    workplaceId: r.workplaceId,
    scopeLabel: r.workplace?.name ?? "All branches",
    label: r.label,
    periodStart: toIsoDate(r.periodStart),
    periodEnd: toIsoDate(r.periodEnd),
    timezone: r.timezone,
    currency: r.currency,
    roundingRule: r.roundingRule,
    status: r.status,
    activeRevisionNumber: r.activeRevisionNumber,
    inputFingerprint: r.inputFingerprint,
    reviewedFingerprint: r.reviewedFingerprint,
    employeeCount: r.employeeCount,
    blockerCount: r.blockerCount,
    warningCount: r.warningCount,
    totals: {
      earnedMinor: r.totalEarnedMinor.toString(),
      adjustmentsNetMinor: r.totalAdjustmentsNetMinor.toString(),
      netPayableMinor: r.totalNetPayableMinor.toString(),
      paymentsMinor: r.totalPaymentsMinor.toString(),
      advanceOutstandingMinor: r.totalAdvanceOutstandingMinor.toString(),
      remainingDuesMinor: r.totalRemainingDuesMinor.toString(),
    },
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    reviewedByName: r.reviewedBy?.displayName ?? null,
    reviewNotes: r.reviewNotes,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    approvedByName: r.approvedBy?.displayName ?? null,
    approvalNotes: r.approvalNotes,
    closedAt: r.closedAt?.toISOString() ?? null,
    closedByName: r.closedBy?.displayName ?? null,
    closeNotes: r.closeNotes,
    reopenedAt: r.reopenedAt?.toISOString() ?? null,
    reopenedByName: r.reopenedBy?.displayName ?? null,
    reopenReason: r.reopenReason,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function createPayrollRun(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof createPayrollRunSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:run:review",
    "You do not have permission to create a payroll run.",
  );
  await requireCapability(prisma, actor.organizationId, "payroll", "create a payroll run");

  const data = createPayrollRunSchema.parse(input);
  if (data.periodEnd < data.periodStart) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Period end date cannot be earlier than period start date.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const wpId = data.workplaceId ?? null;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${actor.organizationId}:payroll-create`}))`;

    const existingRuns = await tx.payrollRun.findMany({
      where: {
        organizationId: actor.organizationId,
        status: { not: "SUPERSEDED" },
      },
      select: {
        id: true,
        label: true,
        workplaceId: true,
        periodStart: true,
        periodEnd: true,
        status: true,
      },
    });

    for (const r of existingRuns) {
      if (
        scopeMatches(r.workplaceId, wpId) &&
        dateRangesOverlap(
          toIsoDate(r.periodStart),
          toIsoDate(r.periodEnd),
          data.periodStart,
          data.periodEnd,
        )
      ) {
        throw new AppError(
          "CONFLICT",
          `Overlaps existing payroll run "${r.label}" (${toIsoDate(r.periodStart)} to ${toIsoDate(r.periodEnd)}, ${r.status}).`,
        );
      }
    }

    const snap = await computeRunSnapshotTx(tx, {
      organizationId: actor.organizationId,
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
      workplaceId: wpId,
    });

    const label =
      data.label ??
      `${data.periodStart} to ${data.periodEnd} — ${snap.scopeLabel}`;

    const created = await tx.payrollRun.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: wpId,
        label,
        periodStart: parseIsoDate(data.periodStart),
        periodEnd: parseIsoDate(data.periodEnd),
        timezone: snap.timezone,
        currency: snap.currency,
        roundingRule: snap.roundingRule,
        status: "DRAFT",
        inputFingerprint: snap.inputFingerprint,
        employeeCount: snap.employeeCount,
        blockerCount: snap.blockerCount,
        warningCount: snap.warningCount,
        totalEarnedMinor: BigInt(snap.totals.earnedMinor),
        totalAdjustmentsNetMinor: BigInt(snap.totals.adjustmentsNetMinor),
        totalNetPayableMinor: BigInt(snap.totals.netPayableMinor),
        totalPaymentsMinor: BigInt(snap.totals.paymentsMinor),
        totalAdvanceOutstandingMinor: BigInt(snap.totals.advanceOutstandingMinor),
        totalRemainingDuesMinor: BigInt(snap.totals.remainingDuesMinor),
        latestDraftSnapshot: snap as unknown as Prisma.InputJsonValue,
        discrepanciesSnapshot: snap.discrepancies as unknown as Prisma.InputJsonValue,
        createdByUserId: actor.userId,
      },
      include: { workplace: { select: { name: true } } },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.run_created",
      entityType: "payroll_run",
      entityId: created.id,
      metadata: {
        label,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        workplaceId: wpId,
        employeeCount: snap.employeeCount,
        blockerCount: snap.blockerCount,
      },
      correlationId,
    });

    return serializeRunSummary(created);
  });
}

export async function reviewPayrollRun(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input?: z.input<typeof transitionNoteSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:run:review",
    "You do not have permission to review payroll runs.",
  );
  const data = transitionNoteSchema.parse(input ?? {});

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    await acquireRunLockTx(tx, actor.organizationId, runId);
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
    if (run.status === "CLOSED" || run.status === "SUPERSEDED") {
      throw new AppError(
        "CONFLICT",
        "Closed payroll runs cannot be re-reviewed directly. Reopen the run first or add a later-period adjustment.",
      );
    }

    const snap = await computeRunSnapshotTx(tx, {
      organizationId: actor.organizationId,
      periodStart: toIsoDate(run.periodStart),
      periodEnd: toIsoDate(run.periodEnd),
      workplaceId: run.workplaceId,
    });

    const updated = await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "IN_REVIEW",
        inputFingerprint: snap.inputFingerprint,
        reviewedFingerprint: snap.inputFingerprint,
        reviewedByUserId: actor.userId,
        reviewedAt: new Date(),
        reviewNotes: data.notes ?? run.reviewNotes,
        // Reset approval whenever reviewed fresh so a stale approval can never be closed.
        approvedByUserId: null,
        approvedAt: null,
        approvalNotes: null,
        employeeCount: snap.employeeCount,
        blockerCount: snap.blockerCount,
        warningCount: snap.warningCount,
        totalEarnedMinor: BigInt(snap.totals.earnedMinor),
        totalAdjustmentsNetMinor: BigInt(snap.totals.adjustmentsNetMinor),
        totalNetPayableMinor: BigInt(snap.totals.netPayableMinor),
        totalPaymentsMinor: BigInt(snap.totals.paymentsMinor),
        totalAdvanceOutstandingMinor: BigInt(snap.totals.advanceOutstandingMinor),
        totalRemainingDuesMinor: BigInt(snap.totals.remainingDuesMinor),
        latestDraftSnapshot: snap as unknown as Prisma.InputJsonValue,
        discrepanciesSnapshot: snap.discrepancies as unknown as Prisma.InputJsonValue,
      },
      include: {
        workplace: { select: { name: true } },
        reviewedBy: { select: { displayName: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.run_reviewed",
      entityType: "payroll_run",
      entityId: run.id,
      metadata: {
        blockerCount: snap.blockerCount,
        warningCount: snap.warningCount,
        netPayableMinor: snap.totals.netPayableMinor,
        fingerprint: snap.inputFingerprint,
      },
      correlationId,
    });

    return {
      run: serializeRunSummary(updated),
      snapshot: snap,
    };
  });
}

export async function approvePayrollRun(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input?: z.input<typeof transitionNoteSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:run:approve",
    "You do not have permission to approve payroll runs.",
  );
  const data = transitionNoteSchema.parse(input ?? {});

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    await acquireRunLockTx(tx, actor.organizationId, runId);
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
    if (run.status !== "IN_REVIEW") {
      throw new AppError(
        "CONFLICT",
        "Run 'Review payroll' first before approving this period.",
      );
    }

    const liveSnap = await computeRunSnapshotTx(tx, {
      organizationId: actor.organizationId,
      periodStart: toIsoDate(run.periodStart),
      periodEnd: toIsoDate(run.periodEnd),
      workplaceId: run.workplaceId,
    });

    if (liveSnap.inputFingerprint !== run.reviewedFingerprint) {
      await tx.payrollRun.update({
        where: { id: run.id },
        data: {
          status: "DRAFT",
          inputFingerprint: liveSnap.inputFingerprint,
          blockerCount: liveSnap.blockerCount,
          warningCount: liveSnap.warningCount,
          latestDraftSnapshot: liveSnap as unknown as Prisma.InputJsonValue,
          discrepanciesSnapshot: liveSnap.discrepancies as unknown as Prisma.InputJsonValue,
        },
      });
      throw new AppError(
        "CONFLICT",
        "Source attendance, leave, pay rate, or adjustment changed after review. Click 'Review payroll' again before approving.",
      );
    }

    if (liveSnap.blockerCount > 0) {
      throw new AppError(
        "CONFLICT",
        `Cannot approve payroll: ${liveSnap.blockerCount} blocking discrepancy item(s) must be resolved first.`,
      );
    }

    const updated = await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "APPROVED",
        approvedByUserId: actor.userId,
        approvedAt: new Date(),
        approvalNotes: data.notes ?? null,
      },
      include: {
        workplace: { select: { name: true } },
        reviewedBy: { select: { displayName: true } },
        approvedBy: { select: { displayName: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.run_approved",
      entityType: "payroll_run",
      entityId: run.id,
      metadata: {
        netPayableMinor: liveSnap.totals.netPayableMinor,
        fingerprint: liveSnap.inputFingerprint,
      },
      correlationId,
    });

    return serializeRunSummary(updated);
  });
}

export async function closePayrollRun(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input?: z.input<typeof transitionNoteSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:run:close",
    "You do not have permission to close and lock payroll runs.",
  );
  const data = transitionNoteSchema.parse(input ?? {});

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    await acquireRunLockTx(tx, actor.organizationId, runId);
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");

    // Idempotent retry / concurrent second close returns the already-created revision!
    if (run.status === "CLOSED" && run.activeRevisionNumber > 0) {
      const existingRev = await tx.payrollRunRevision.findUnique({
        where: {
          organizationId_payrollRunId_revisionNumber: {
            organizationId: actor.organizationId,
            payrollRunId: run.id,
            revisionNumber: run.activeRevisionNumber,
          },
        },
      });
      if (existingRev) {
        return {
          run: serializeRunSummary(run),
          revisionId: existingRev.id,
          revisionNumber: existingRev.revisionNumber,
          alreadyClosed: true,
        };
      }
    }

    if (run.status !== "APPROVED") {
      throw new AppError(
        "CONFLICT",
        "Payroll must be reviewed and approved before closing.",
      );
    }

    const liveSnap = await computeRunSnapshotTx(tx, {
      organizationId: actor.organizationId,
      periodStart: toIsoDate(run.periodStart),
      periodEnd: toIsoDate(run.periodEnd),
      workplaceId: run.workplaceId,
    });

    if (liveSnap.inputFingerprint !== run.reviewedFingerprint) {
      await tx.payrollRun.update({
        where: { id: run.id },
        data: {
          status: "DRAFT",
          approvedByUserId: null,
          approvedAt: null,
          inputFingerprint: liveSnap.inputFingerprint,
          blockerCount: liveSnap.blockerCount,
          warningCount: liveSnap.warningCount,
          latestDraftSnapshot: liveSnap as unknown as Prisma.InputJsonValue,
          discrepanciesSnapshot: liveSnap.discrepancies as unknown as Prisma.InputJsonValue,
        },
      });
      throw new AppError(
        "CONFLICT",
        "Payroll inputs changed after review. Closing stopped to prevent locking stale totals — click 'Review payroll' again.",
      );
    }

    if (liveSnap.blockerCount > 0) {
      throw new AppError(
        "CONFLICT",
        `Cannot close payroll: ${liveSnap.blockerCount} blocker(s) remain unresolved.`,
      );
    }

    const nextRevNumber = run.activeRevisionNumber + 1;

    // Fetch previous revision (if reopened) to record delta cleanly in summarySnapshot.
    const prevRev =
      run.activeRevisionNumber > 0
        ? await tx.payrollRunRevision.findUnique({
            where: {
              organizationId_payrollRunId_revisionNumber: {
                organizationId: actor.organizationId,
                payrollRunId: run.id,
                revisionNumber: run.activeRevisionNumber,
              },
            },
          })
        : null;

    if (prevRev) {
      await tx.payrollRunRevision.updateMany({
        where: {
          organizationId: actor.organizationId,
          payrollRunId: run.id,
          isCurrent: true,
        },
        data: { isCurrent: false },
      });
    }

    const revisionId = randomUUID();
    const closedAt = new Date();
    const netDeltaMinor = prevRev
      ? BigInt(liveSnap.totals.netPayableMinor) - prevRev.totalNetPayableMinor
      : null;

    const revision = await tx.payrollRunRevision.create({
      data: {
        id: revisionId,
        organizationId: actor.organizationId,
        payrollRunId: run.id,
        revisionNumber: nextRevNumber,
        isCurrent: true,
        periodStart: run.periodStart,
        periodEnd: run.periodEnd,
        timezone: liveSnap.timezone,
        currency: liveSnap.currency,
        roundingRule: liveSnap.roundingRule,
        inputFingerprint: liveSnap.inputFingerprint,
        employeeCount: liveSnap.employeeCount,
        totalEarnedMinor: BigInt(liveSnap.totals.earnedMinor),
        totalAdjustmentsNetMinor: BigInt(liveSnap.totals.adjustmentsNetMinor),
        totalNetPayableMinor: BigInt(liveSnap.totals.netPayableMinor),
        totalPaymentsAtCloseMinor: BigInt(liveSnap.totals.paymentsMinor),
        totalAdvanceOutstandingMinor: BigInt(liveSnap.totals.advanceOutstandingMinor),
        totalRemainingDuesAtClose: BigInt(liveSnap.totals.remainingDuesMinor),
        summarySnapshot: {
          scopeLabel: liveSnap.scopeLabel,
          policyRefs: liveSnap.policyRefs,
          warningCount: liveSnap.warningCount,
          warnings: liveSnap.discrepancies.filter((d) => d.severity === "WARNING"),
          previousRevisionNumber: prevRev?.revisionNumber ?? null,
          netPayableDeltaMinor: netDeltaMinor?.toString() ?? null,
        } as unknown as Prisma.InputJsonValue,
        reviewedByUserId: run.reviewedByUserId,
        reviewedAt: run.reviewedAt,
        approvedByUserId: run.approvedByUserId,
        approvedAt: run.approvedAt,
        closedByUserId: actor.userId,
        closedAt,
        closeNotes: data.notes ?? null,
        reopenReason: prevRev ? run.reopenReason : null,
      },
    });

    // Write immutable per-employee pay statements inside the exact same transaction.
    for (const emp of liveSnap.employees) {
      await tx.payrollStatement.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          payrollRunId: run.id,
          revisionId,
          revisionNumber: nextRevNumber,
          employeeId: emp.employeeId,
          employeeCode: emp.employeeCode,
          employeeName: emp.employeeName,
          workplaceId: emp.workplaceId,
          workplaceName: emp.workplaceName,
          departmentName: emp.departmentName,
          currency: emp.currency,
          periodStart: run.periodStart,
          periodEnd: run.periodEnd,
          rateSummary: emp.rateSummary,
          periodCalendarDays: emp.periodCalendarDays,
          eligibleDays: emp.eligibleDays,
          regularMinutesTotal: emp.regularMinutesTotal,
          approvedOvertimeMinutesTotal: emp.approvedOvertimeMinutesTotal,
          paidLeaveHundredths: emp.paidLeaveHundredths,
          unpaidLeaveHundredths: emp.unpaidLeaveHundredths,
          earnedMinor: BigInt(emp.earnedMinor),
          adjustmentsNetMinor: BigInt(emp.adjustmentsNetMinor),
          additionsMinor: BigInt(emp.additionsMinor),
          deductionsMinor: BigInt(emp.deductionsMinor),
          advanceRepaymentsMinor: BigInt(emp.advanceRepaymentsMinor),
          advancesDisbursedMinor: BigInt(emp.advancesDisbursedMinor),
          advanceOutstandingMinor: BigInt(emp.advanceOutstandingMinor),
          netPayableMinor: BigInt(emp.netPayableMinor),
          paymentsAtCloseMinor: BigInt(emp.paymentsMinor),
          remainingDuesAtCloseMinor: BigInt(emp.remainingDuesMinor),
          linesSnapshot: emp.lines as unknown as Prisma.InputJsonValue,
          ratesSnapshot: emp.ratesUsed as unknown as Prisma.InputJsonValue,
          inputsTraceSnapshot: emp.inputsTrace as unknown as Prisma.InputJsonValue,
        },
      });
    }

    // Complete any pending reopen correction record cleanly.
    await tx.payrollCorrection.updateMany({
      where: {
        organizationId: actor.organizationId,
        payrollRunId: run.id,
        status: "PENDING_RECLOSE",
      },
      data: {
        newRevisionId: revisionId,
        status: "APPLIED",
      },
    });

    const updatedRun = await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "CLOSED",
        activeRevisionNumber: nextRevNumber,
        closedByUserId: actor.userId,
        closedAt,
        closeNotes: data.notes ?? null,
        employeeCount: liveSnap.employeeCount,
        blockerCount: 0,
        warningCount: liveSnap.warningCount,
        totalEarnedMinor: BigInt(liveSnap.totals.earnedMinor),
        totalAdjustmentsNetMinor: BigInt(liveSnap.totals.adjustmentsNetMinor),
        totalNetPayableMinor: BigInt(liveSnap.totals.netPayableMinor),
        totalPaymentsMinor: BigInt(liveSnap.totals.paymentsMinor),
        totalAdvanceOutstandingMinor: BigInt(liveSnap.totals.advanceOutstandingMinor),
        totalRemainingDuesMinor: BigInt(liveSnap.totals.remainingDuesMinor),
        latestDraftSnapshot: liveSnap as unknown as Prisma.InputJsonValue,
        discrepanciesSnapshot: liveSnap.discrepancies as unknown as Prisma.InputJsonValue,
      },
      include: {
        workplace: { select: { name: true } },
        reviewedBy: { select: { displayName: true } },
        approvedBy: { select: { displayName: true } },
        closedBy: { select: { displayName: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.run_closed",
      entityType: "payroll_run_revision",
      entityId: revision.id,
      metadata: {
        payrollRunId: run.id,
        revisionNumber: nextRevNumber,
        employeeCount: liveSnap.employeeCount,
        netPayableMinor: liveSnap.totals.netPayableMinor,
        fingerprint: liveSnap.inputFingerprint,
        previousRevisionNumber: prevRev?.revisionNumber ?? null,
      },
      correlationId,
    });

    return {
      run: serializeRunSummary(updatedRun),
      revisionId: revision.id,
      revisionNumber: revision.revisionNumber,
      alreadyClosed: false,
    };
  });
}

export async function reopenPayrollRun(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input: z.input<typeof reopenRunSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:run:close",
    "You do not have permission to reopen a closed payroll run.",
  );
  const data = reopenRunSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    await acquireRunLockTx(tx, actor.organizationId, runId);
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
    if (run.status !== "CLOSED" || run.activeRevisionNumber < 1) {
      throw new AppError("CONFLICT", "Only a closed payroll run can be reopened.");
    }

    const baseRev = await tx.payrollRunRevision.findUnique({
      where: {
        organizationId_payrollRunId_revisionNumber: {
          organizationId: actor.organizationId,
          payrollRunId: run.id,
          revisionNumber: run.activeRevisionNumber,
        },
      },
    });
    if (!baseRev) {
      throw new AppError("NOT_FOUND", "Base revision not found.");
    }

    await tx.payrollCorrection.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        payrollRunId: run.id,
        baseRevisionId: baseRev.id,
        correctionMode: "REOPENED_REVISION",
        status: "PENDING_RECLOSE",
        reason: data.reason,
        createdByUserId: actor.userId,
      },
    });

    const updated = await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "REOPENED",
        reopenedByUserId: actor.userId,
        reopenedAt: new Date(),
        reopenReason: data.reason,
        reviewedFingerprint: null,
        approvedByUserId: null,
        approvedAt: null,
        approvalNotes: null,
      },
      include: {
        workplace: { select: { name: true } },
        reopenedBy: { select: { displayName: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.run_reopened",
      entityType: "payroll_run",
      entityId: run.id,
      metadata: {
        baseRevisionNumber: baseRev.revisionNumber,
        reason: data.reason,
      },
      correlationId,
    });

    return serializeRunSummary(updated);
  });
}

export async function recordLaterPeriodCorrection(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input: z.input<typeof laterPeriodCorrectionSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:ledger:write",
    "You do not have permission to create payroll correction adjustments.",
  );
  const data = laterPeriodCorrectionSchema.parse(input);
  if (data.targetPeriodEnd < data.targetPeriodStart) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Target period end date cannot be earlier than start date.",
    );
  }
  const amountMag = parsePositiveAmountMinor(data.amountMinor);
  const signedAmount = data.entryType === "DEDUCTION" ? -amountMag : amountMag;

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run || run.activeRevisionNumber < 1) {
      throw new AppError("NOT_FOUND", "Finalized payroll run not found.");
    }

    const baseRev = await tx.payrollRunRevision.findUnique({
      where: {
        organizationId_payrollRunId_revisionNumber: {
          organizationId: actor.organizationId,
          payrollRunId: run.id,
          revisionNumber: run.activeRevisionNumber,
        },
      },
    });
    if (!baseRev) throw new AppError("NOT_FOUND", "Finalized revision not found.");

    // Ensure the target period is NOT already closed.
    const closedOverlap = await tx.payrollRun.findFirst({
      where: {
        organizationId: actor.organizationId,
        status: "CLOSED",
        periodStart: { lte: parseIsoDate(data.targetPeriodEnd) },
        periodEnd: { gte: parseIsoDate(data.targetPeriodStart) },
      },
      select: { label: true },
    });
    if (closedOverlap) {
      throw new AppError(
        "CONFLICT",
        `Target period overlaps already-closed run "${closedOverlap.label}". Choose an open future period.`,
      );
    }

    // Idempotent ledger entry
    const existingLedger = await tx.employeeFinancialLedgerEntry.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: actor.organizationId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (existingLedger) {
      return { duplicate: true, ledgerEntryId: existingLedger.id };
    }

    const ledgerId = randomUUID();
    await tx.employeeFinancialLedgerEntry.create({
      data: {
        id: ledgerId,
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        entryClass: "ADJUSTMENT",
        entryType: data.entryType as FinancialEntryType,
        amountMinor: signedAmount,
        currency: run.currency,
        effectiveDate: parseIsoDate(data.effectiveDate),
        periodStart: parseIsoDate(data.targetPeriodStart),
        periodEnd: parseIsoDate(data.targetPeriodEnd),
        description: `Late correction (ref ${run.label} rev ${baseRev.revisionNumber}): ${data.reason}`,
        reference: data.reference ?? `CORR-R${baseRev.revisionNumber}`,
        sourceType: "payroll_correction",
        sourceId: baseRev.id,
        idempotencyKey: data.idempotencyKey,
        actorUserId: actor.userId,
      },
    });

    await tx.payrollCorrection.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        payrollRunId: run.id,
        baseRevisionId: baseRev.id,
        employeeId: data.employeeId,
        correctionMode: "LATER_PERIOD_ADJUSTMENT",
        status: "APPLIED",
        entryType: data.entryType as FinancialEntryType,
        amountMinor: signedAmount,
        currency: run.currency,
        targetPeriodStart: parseIsoDate(data.targetPeriodStart),
        targetPeriodEnd: parseIsoDate(data.targetPeriodEnd),
        ledgerEntryId: ledgerId,
        reason: data.reason,
        createdByUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.correction_later_period",
      entityType: "payroll_run",
      entityId: run.id,
      metadata: {
        baseRevisionNumber: baseRev.revisionNumber,
        employeeId: data.employeeId,
        entryType: data.entryType,
        amountMinor: signedAmount.toString(),
        targetPeriodStart: data.targetPeriodStart,
        targetPeriodEnd: data.targetPeriodEnd,
        reason: data.reason,
      },
      correlationId,
    });

    return { duplicate: false, ledgerEntryId: ledgerId };
  });
}

export async function recordExternalPayrollPayment(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  input: z.input<typeof recordPaymentSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:payment:record",
    "You do not have permission to record payroll payments.",
  );
  const data = recordPaymentSchema.parse(input);
  const amountMag = parsePositiveAmountMinor(data.amountMinor);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    await acquireRunLockTx(tx, actor.organizationId, runId);
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
    });
    if (!run || run.activeRevisionNumber < 1) {
      throw new AppError(
        "CONFLICT",
        "Close and lock the payroll run before recording external settlement payments.",
      );
    }

    // Strict idempotency check
    const existingByKey = await tx.employeeFinancialLedgerEntry.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: actor.organizationId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (existingByKey) {
      return {
        duplicate: true,
        entryId: existingByKey.id,
        warnings: [] as string[],
      };
    }

    const currentRev = await tx.payrollRunRevision.findUnique({
      where: {
        organizationId_payrollRunId_revisionNumber: {
          organizationId: actor.organizationId,
          payrollRunId: run.id,
          revisionNumber: run.activeRevisionNumber,
        },
      },
    });
    if (!currentRev) {
      throw new AppError("NOT_FOUND", "Finalized revision not found.");
    }

    const stmt = await tx.payrollStatement.findUnique({
      where: {
        organizationId_revisionId_employeeId: {
          organizationId: actor.organizationId,
          revisionId: currentRev.id,
          employeeId: data.employeeId,
        },
      },
    });
    if (!stmt) {
      throw new AppError(
        "NOT_FOUND",
        "Employee is not part of this finalized payroll revision.",
      );
    }

    const warnings: string[] = [];

    // Check duplicate payment reference (surfaced, NOT silently swallowed)
    const dupRef = await tx.employeeFinancialLedgerEntry.findFirst({
      where: {
        organizationId: actor.organizationId,
        entryClass: "PAYMENT",
        reference: data.reference,
      },
      select: { id: true },
    });
    if (dupRef) {
      warnings.push(
        `Duplicate payment reference "${data.reference}" already exists on another payment entry — flagged for review.`,
      );
    }

    // Compute live paid total for this employee & period to detect overpayment
    const priorPayments = await tx.employeeFinancialLedgerEntry.findMany({
      where: {
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        entryClass: "PAYMENT",
        OR: [
          {
            periodStart: { lte: run.periodEnd },
            periodEnd: { gte: run.periodStart },
          },
          { sourceId: run.id },
        ],
      },
      select: { amountMinor: true },
    });
    let paidSoFar = 0n;
    for (const p of priorPayments) {
      paidSoFar += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
    }
    const newTotalPaid = paidSoFar + amountMag;
    const overpayment = newTotalPaid > stmt.netPayableMinor;
    if (overpayment) {
      warnings.push(
        `Total recorded payments exceed the approved net payable amount. Approved payable stays unchanged — review the credit balance.`,
      );
    }

    const created = await tx.employeeFinancialLedgerEntry.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        entryClass: "PAYMENT",
        entryType: data.entryType as FinancialEntryType,
        amountMinor: -amountMag,
        currency: stmt.currency,
        effectiveDate: parseIsoDate(data.effectiveDate),
        periodStart: run.periodStart,
        periodEnd: run.periodEnd,
        description:
          data.description ??
          `External payment for ${run.label} (rev ${currentRev.revisionNumber})`,
        reference: data.reference,
        sourceType: "payroll_payment",
        sourceId: run.id,
        idempotencyKey: data.idempotencyKey,
        metadata: {
          payrollRunId: run.id,
          revisionNumber: currentRev.revisionNumber,
          duplicateReferenceWarning: Boolean(dupRef),
          overpaymentWarning: overpayment,
        } as unknown as Prisma.InputJsonValue,
        actorUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.payment_recorded",
      entityType: "employee_financial_ledger_entry",
      entityId: created.id,
      metadata: {
        payrollRunId: run.id,
        revisionNumber: currentRev.revisionNumber,
        employeeId: data.employeeId,
        amountMinor: amountMag.toString(),
        reference: data.reference,
        warnings,
      },
      correlationId,
    });

    return {
      duplicate: false,
      entryId: created.id,
      warnings,
      totalPaidMinor: newTotalPaid.toString(),
      remainingBalanceMinor: (stmt.netPayableMinor - newTotalPaid).toString(),
    };
  });
}

export async function listPayrollRunsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(
    actor.role,
    "payroll:run:read",
    "You do not have permission to view payroll runs.",
  );

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const rows = await tx.payrollRun.findMany({
      where: { organizationId: actor.organizationId },
      include: {
        workplace: { select: { name: true } },
        reviewedBy: { select: { displayName: true } },
        approvedBy: { select: { displayName: true } },
        closedBy: { select: { displayName: true } },
        reopenedBy: { select: { displayName: true } },
      },
      orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
    });

    return rows.map(serializeRunSummary);
  });
}

export async function getPayrollRunDetailForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  requestedRevisionNumber?: number,
) {
  assertPermission(
    actor.role,
    "payroll:run:read",
    "You do not have permission to view payroll run details.",
  );

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const run = await tx.payrollRun.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: runId } },
      include: {
        workplace: { select: { name: true } },
        reviewedBy: { select: { displayName: true } },
        approvedBy: { select: { displayName: true } },
        closedBy: { select: { displayName: true } },
        reopenedBy: { select: { displayName: true } },
        revisions: {
          orderBy: { revisionNumber: "desc" },
          include: {
            reviewedBy: { select: { displayName: true } },
            approvedBy: { select: { displayName: true } },
            closedBy: { select: { displayName: true } },
          },
        },
        corrections: {
          orderBy: { createdAt: "desc" },
          include: {
            employee: { select: { fullName: true, employeeCode: true } },
            createdBy: { select: { displayName: true } },
          },
        },
      },
    });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");

    // Check if live inputs drifted since review (or since last close)
    const liveSnap = await computeRunSnapshotTx(tx, {
      organizationId: actor.organizationId,
      periodStart: toIsoDate(run.periodStart),
      periodEnd: toIsoDate(run.periodEnd),
      workplaceId: run.workplaceId,
    });

    const isStaleSinceReview =
      (run.status === "IN_REVIEW" || run.status === "APPROVED") &&
      run.reviewedFingerprint !== null &&
      liveSnap.inputFingerprint !== run.reviewedFingerprint;

    const selectedRev = requestedRevisionNumber
      ? run.revisions.find((r) => r.revisionNumber === requestedRevisionNumber) ?? null
      : run.revisions.find((r) => r.isCurrent) ?? run.revisions[0] ?? null;

    // Fetch immutable statements for the selected revision + live payment reconciliation!
    const statementsRaw = selectedRev
      ? await tx.payrollStatement.findMany({
          where: {
            organizationId: actor.organizationId,
            revisionId: selectedRev.id,
          },
          orderBy: [{ employeeCode: "asc" }, { employeeName: "asc" }],
        })
      : [];

    const periodPayments = await tx.employeeFinancialLedgerEntry.findMany({
      where: {
        organizationId: actor.organizationId,
        entryClass: "PAYMENT",
        OR: [
          {
            periodStart: { lte: run.periodEnd },
            periodEnd: { gte: run.periodStart },
          },
          { sourceId: run.id },
        ],
      },
      include: {
        employee: { select: { fullName: true, employeeCode: true } },
        actor: { select: { displayName: true } },
      },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
    });

    // Duplicate reference detection across period payments
    const refCounts = new Map<string, number>();
    for (const p of periodPayments) {
      if (p.reference) {
        refCounts.set(p.reference, (refCounts.get(p.reference) ?? 0) + 1);
      }
    }

    const statements = statementsRaw.map((s) => {
      const empPayments = periodPayments.filter((p) => p.employeeId === s.employeeId);
      let paidMinor = 0n;
      let hasDupRef = false;
      for (const p of empPayments) {
        paidMinor += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
        if (p.reference && (refCounts.get(p.reference) ?? 0) > 1) hasDupRef = true;
      }
      const remainingBalanceMinor = s.netPayableMinor - paidMinor;
      return {
        id: s.id,
        payrollRunId: s.payrollRunId,
        revisionId: s.revisionId,
        revisionNumber: s.revisionNumber,
        employeeId: s.employeeId,
        employeeCode: s.employeeCode,
        employeeName: s.employeeName,
        workplaceName: s.workplaceName,
        departmentName: s.departmentName,
        currency: s.currency,
        periodStart: toIsoDate(s.periodStart),
        periodEnd: toIsoDate(s.periodEnd),
        rateSummary: s.rateSummary,
        periodCalendarDays: s.periodCalendarDays,
        eligibleDays: s.eligibleDays,
        regularMinutesTotal: s.regularMinutesTotal,
        approvedOvertimeMinutesTotal: s.approvedOvertimeMinutesTotal,
        paidLeaveHundredths: s.paidLeaveHundredths,
        unpaidLeaveHundredths: s.unpaidLeaveHundredths,
        earnedMinor: s.earnedMinor.toString(),
        adjustmentsNetMinor: s.adjustmentsNetMinor.toString(),
        additionsMinor: s.additionsMinor.toString(),
        deductionsMinor: s.deductionsMinor.toString(),
        advanceRepaymentsMinor: s.advanceRepaymentsMinor.toString(),
        advancesDisbursedMinor: s.advancesDisbursedMinor.toString(),
        advanceOutstandingMinor: s.advanceOutstandingMinor.toString(),
        netPayableMinor: s.netPayableMinor.toString(),
        paymentsAtCloseMinor: s.paymentsAtCloseMinor.toString(),
        paymentsRecordedMinor: paidMinor.toString(),
        remainingBalanceMinor: remainingBalanceMinor.toString(),
        hasOverpaymentWarning: remainingBalanceMinor < 0n,
        hasDuplicateRefWarning: hasDupRef,
        lines: s.linesSnapshot as unknown as SnapshotLineSerialized[],
        ratesUsed: s.ratesSnapshot,
        inputsTrace: s.inputsTraceSnapshot,
      };
    });

    let totalReconciledPaid = 0n;
    for (const s of statements) totalReconciledPaid += BigInt(s.paymentsRecordedMinor);

    const revNetPayable = selectedRev?.totalNetPayableMinor ?? 0n;
    const hasPostCloseInputDrift =
      selectedRev !== null &&
      liveSnap.inputFingerprint !== selectedRev.inputFingerprint;

    return {
      run: serializeRunSummary(run),
      isStaleSinceReview,
      hasPostCloseInputDrift,
      liveDraftSnapshot:
        run.status === "CLOSED" ? (run.latestDraftSnapshot as unknown as ComputedRunSnapshot) : liveSnap,
      revisions: run.revisions.map((r) => ({
        id: r.id,
        revisionNumber: r.revisionNumber,
        isCurrent: r.isCurrent,
        periodStart: toIsoDate(r.periodStart),
        periodEnd: toIsoDate(r.periodEnd),
        currency: r.currency,
        roundingRule: r.roundingRule,
        employeeCount: r.employeeCount,
        totalEarnedMinor: r.totalEarnedMinor.toString(),
        totalAdjustmentsNetMinor: r.totalAdjustmentsNetMinor.toString(),
        totalNetPayableMinor: r.totalNetPayableMinor.toString(),
        totalPaymentsAtCloseMinor: r.totalPaymentsAtCloseMinor.toString(),
        totalAdvanceOutstandingMinor: r.totalAdvanceOutstandingMinor.toString(),
        totalRemainingDuesAtClose: r.totalRemainingDuesAtClose.toString(),
        summarySnapshot: r.summarySnapshot,
        reviewedByName: r.reviewedBy?.displayName ?? null,
        approvedByName: r.approvedBy?.displayName ?? null,
        closedByName: r.closedBy?.displayName ?? null,
        closedAt: r.closedAt.toISOString(),
        closeNotes: r.closeNotes,
        reopenReason: r.reopenReason,
      })),
      selectedRevisionNumber: selectedRev?.revisionNumber ?? null,
      statements,
      reconciliation: selectedRev
        ? {
            netPayableMinor: revNetPayable.toString(),
            paymentsRecordedMinor: totalReconciledPaid.toString(),
            remainingBalanceMinor: (revNetPayable - totalReconciledPaid).toString(),
            duplicateReferences: [...refCounts.entries()]
              .filter(([, count]) => count > 1)
              .map(([ref]) => ref),
            overpaymentCount: statements.filter((s) => s.hasOverpaymentWarning).length,
          }
        : null,
      payments: periodPayments.map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        employeeName: p.employee.fullName,
        employeeCode: p.employee.employeeCode,
        entryType: p.entryType,
        amountMinor: (p.amountMinor < 0n ? -p.amountMinor : p.amountMinor).toString(),
        currency: p.currency,
        effectiveDate: toIsoDate(p.effectiveDate),
        reference: p.reference,
        description: p.description,
        actorName: p.actor?.displayName ?? null,
        isDuplicateReference: Boolean(p.reference && (refCounts.get(p.reference) ?? 0) > 1),
        metadata: p.metadata,
        createdAt: p.createdAt.toISOString(),
      })),
      corrections: run.corrections.map((c) => ({
        id: c.id,
        correctionMode: c.correctionMode,
        status: c.status,
        employeeName: c.employee?.fullName ?? "Entire run",
        entryType: c.entryType,
        amountMinor: c.amountMinor?.toString() ?? null,
        currency: c.currency,
        targetPeriodStart: c.targetPeriodStart ? toIsoDate(c.targetPeriodStart) : null,
        targetPeriodEnd: c.targetPeriodEnd ? toIsoDate(c.targetPeriodEnd) : null,
        reason: c.reason,
        actorName: c.createdBy?.displayName ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  });
}

export async function listStatementsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  const canAll = hasPermission(actor.role, "payroll:statement:read:all");
  const canSelf = hasPermission(actor.role, "payroll:statement:read:self");
  if (!canAll && !canSelf) {
    throw new AppError("FORBIDDEN", "You cannot view pay statements.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    let filterEmpId: string | undefined;
    if (!canAll) {
      const own = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!own) return [];
      filterEmpId = own.id;
    }

    const rows = await tx.payrollStatement.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(filterEmpId ? { employeeId: filterEmpId } : {}),
      },
      include: {
        revision: { select: { isCurrent: true, closedAt: true } },
        payrollRun: { select: { label: true } },
      },
      orderBy: [{ periodStart: "desc" }, { revisionNumber: "desc" }],
      take: 100,
    });

    // Attach live payment totals for each employee statement period
    const payments = await tx.employeeFinancialLedgerEntry.findMany({
      where: {
        organizationId: actor.organizationId,
        entryClass: "PAYMENT",
        ...(filterEmpId ? { employeeId: filterEmpId } : {}),
      },
      select: {
        employeeId: true,
        amountMinor: true,
        periodStart: true,
        periodEnd: true,
        sourceId: true,
      },
    });

    return rows.map((s) => {
      let paidMinor = 0n;
      for (const p of payments) {
        if (p.employeeId !== s.employeeId) continue;
        const matchesRun = p.sourceId === s.payrollRunId;
        const matchesPeriod =
          p.periodStart &&
          p.periodEnd &&
          dateRangesOverlap(
            toIsoDate(p.periodStart),
            toIsoDate(p.periodEnd),
            toIsoDate(s.periodStart),
            toIsoDate(s.periodEnd),
          );
        if (matchesRun || matchesPeriod) {
          paidMinor += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
        }
      }
      return {
        id: s.id,
        payrollRunId: s.payrollRunId,
        runLabel: s.payrollRun.label,
        revisionId: s.revisionId,
        revisionNumber: s.revisionNumber,
        isCurrentRevision: s.revision.isCurrent,
        closedAt: s.revision.closedAt.toISOString(),
        employeeId: s.employeeId,
        employeeCode: s.employeeCode,
        employeeName: s.employeeName,
        workplaceName: s.workplaceName,
        departmentName: s.departmentName,
        currency: s.currency,
        periodStart: toIsoDate(s.periodStart),
        periodEnd: toIsoDate(s.periodEnd),
        rateSummary: s.rateSummary,
        eligibleDays: s.eligibleDays,
        periodCalendarDays: s.periodCalendarDays,
        regularMinutesTotal: s.regularMinutesTotal,
        approvedOvertimeMinutesTotal: s.approvedOvertimeMinutesTotal,
        paidLeaveHundredths: s.paidLeaveHundredths,
        unpaidLeaveHundredths: s.unpaidLeaveHundredths,
        earnedMinor: s.earnedMinor.toString(),
        adjustmentsNetMinor: s.adjustmentsNetMinor.toString(),
        advanceOutstandingMinor: s.advanceOutstandingMinor.toString(),
        netPayableMinor: s.netPayableMinor.toString(),
        paymentsRecordedMinor: paidMinor.toString(),
        remainingBalanceMinor: (s.netPayableMinor - paidMinor).toString(),
        lines: s.linesSnapshot as unknown as SnapshotLineSerialized[],
        ratesUsed: s.ratesSnapshot,
        inputsTrace: s.inputsTraceSnapshot,
      };
    });
  });
}

export async function getStatementByIdForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  statementId: string,
) {
  const canAll = hasPermission(actor.role, "payroll:statement:read:all");
  const canSelf = hasPermission(actor.role, "payroll:statement:read:self");
  if (!canAll && !canSelf) {
    throw new AppError("FORBIDDEN", "You cannot view pay statements.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const stmt = await tx.payrollStatement.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: statementId,
        },
      },
      include: {
        revision: {
          select: {
            isCurrent: true,
            closedAt: true,
            closedBy: { select: { displayName: true } },
            approvedBy: { select: { displayName: true } },
            roundingRule: true,
          },
        },
        payrollRun: { select: { label: true } },
        employee: { select: { userId: true } },
      },
    });
    if (!stmt) throw new AppError("NOT_FOUND", "Pay statement not found.");

    if (!canAll && stmt.employee.userId !== actor.userId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only view your own approved pay statements.",
      );
    }

    const payments = await tx.employeeFinancialLedgerEntry.findMany({
      where: {
        organizationId: actor.organizationId,
        employeeId: stmt.employeeId,
        entryClass: "PAYMENT",
        OR: [
          {
            periodStart: { lte: stmt.periodEnd },
            periodEnd: { gte: stmt.periodStart },
          },
          { sourceId: stmt.payrollRunId },
        ],
      },
      orderBy: [{ effectiveDate: "desc" }],
    });

    let paidMinor = 0n;
    for (const p of payments) {
      paidMinor += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
    }

    return {
      id: stmt.id,
      payrollRunId: stmt.payrollRunId,
      runLabel: stmt.payrollRun.label,
      revisionId: stmt.revisionId,
      revisionNumber: stmt.revisionNumber,
      isCurrentRevision: stmt.revision.isCurrent,
      closedAt: stmt.revision.closedAt.toISOString(),
      closedByName: stmt.revision.closedBy?.displayName ?? null,
      approvedByName: stmt.revision.approvedBy?.displayName ?? null,
      roundingRule: stmt.revision.roundingRule,
      employeeId: stmt.employeeId,
      employeeCode: stmt.employeeCode,
      employeeName: stmt.employeeName,
      workplaceName: stmt.workplaceName,
      departmentName: stmt.departmentName,
      currency: stmt.currency,
      periodStart: toIsoDate(stmt.periodStart),
      periodEnd: toIsoDate(stmt.periodEnd),
      rateSummary: stmt.rateSummary,
      periodCalendarDays: stmt.periodCalendarDays,
      eligibleDays: stmt.eligibleDays,
      regularMinutesTotal: stmt.regularMinutesTotal,
      approvedOvertimeMinutesTotal: stmt.approvedOvertimeMinutesTotal,
      paidLeaveHundredths: stmt.paidLeaveHundredths,
      unpaidLeaveHundredths: stmt.unpaidLeaveHundredths,
      earnedMinor: stmt.earnedMinor.toString(),
      adjustmentsNetMinor: stmt.adjustmentsNetMinor.toString(),
      additionsMinor: stmt.additionsMinor.toString(),
      deductionsMinor: stmt.deductionsMinor.toString(),
      advanceRepaymentsMinor: stmt.advanceRepaymentsMinor.toString(),
      advancesDisbursedMinor: stmt.advancesDisbursedMinor.toString(),
      advanceOutstandingMinor: stmt.advanceOutstandingMinor.toString(),
      netPayableMinor: stmt.netPayableMinor.toString(),
      paymentsAtCloseMinor: stmt.paymentsAtCloseMinor.toString(),
      paymentsRecordedMinor: paidMinor.toString(),
      remainingBalanceMinor: (stmt.netPayableMinor - paidMinor).toString(),
      lines: stmt.linesSnapshot as unknown as SnapshotLineSerialized[],
      ratesUsed: stmt.ratesSnapshot,
      inputsTrace: stmt.inputsTraceSnapshot,
      payments: payments.map((p) => ({
        id: p.id,
        effectiveDate: toIsoDate(p.effectiveDate),
        amountMinor: (p.amountMinor < 0n ? -p.amountMinor : p.amountMinor).toString(),
        reference: p.reference,
        description: p.description,
      })),
    };
  });
}
