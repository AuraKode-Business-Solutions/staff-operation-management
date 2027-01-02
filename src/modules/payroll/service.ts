/**
 * Phase 9 domain service: effective-dated pay rates, append-only employee
 * financial ledger, idempotent entries, repeatable pay preview, and
 * strict role/organization permission enforcement.
 */

import { randomUUID } from "node:crypto";
import type {
  FinancialEntryClass,
  FinancialEntryType,
  PayRateType,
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
  type PayPreviewResult,
  type UnpaidLeaveDayInput,
} from "./calculator";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function parseAmountMinor(value: string | number | bigint): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isInteger(value)) {
      throw new AppError("VALIDATION_ERROR", "Monetary amounts must be integer minor units.");
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new AppError("VALIDATION_ERROR", "Monetary amounts must be integer minor units.");
  }
  return BigInt(trimmed);
}

export const createPayRateSchema = z.object({
  employeeId: z.string().uuid(),
  rateType: z.enum(["MONTHLY", "HOURLY"]),
  amountMinor: z.union([z.string(), z.number().int(), z.bigint()]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  overtimeMultiplierBps: z.number().int().min(10000).max(50000).default(15000),
  standardDailyMinutes: z.number().int().min(60).max(1440).default(480),
  prorationMethod: z
    .enum(["CALENDAR_DAYS", "WORKING_DAYS", "FIXED_30_DAYS"])
    .default("CALENDAR_DAYS"),
  roundingRule: z.enum(["HALF_UP", "HALF_EVEN", "DOWN", "UP"]).default("HALF_UP"),
  effectiveFrom: z.string().regex(ISO_DATE_RE),
  effectiveTo: z.string().regex(ISO_DATE_RE).nullable().optional(),
  /** When true, closes an earlier open-ended rate on the day before effectiveFrom. */
  supersedeOpenEnded: z.boolean().default(true),
  reason: z.string().trim().min(2).max(200).default("Rate update"),
});

export const createLedgerEntrySchema = z.object({
  employeeId: z.string().uuid(),
  entryType: z.enum([
    "ALLOWANCE",
    "INCENTIVE",
    "DEDUCTION",
    "ADVANCE_DISBURSED",
    "ADVANCE_REPAYMENT",
    "REIMBURSEMENT",
    "PARTIAL_PAYMENT",
    "SALARY_SETTLEMENT",
  ]),
  amountMinor: z.union([z.string(), z.number().int(), z.bigint()]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  effectiveDate: z.string().regex(ISO_DATE_RE),
  periodStart: z.string().regex(ISO_DATE_RE).optional(),
  periodEnd: z.string().regex(ISO_DATE_RE).optional(),
  description: z.string().trim().min(2).max(240),
  reference: z.string().trim().max(120).optional(),
  idempotencyKey: z.string().trim().min(4).max(160),
});

export const previewPeriodSchema = z.object({
  periodStart: z.string().regex(ISO_DATE_RE),
  periodEnd: z.string().regex(ISO_DATE_RE),
  employeeId: z.string().uuid().optional(),
});

function entryClassForType(entryType: FinancialEntryType): FinancialEntryClass {
  if (
    entryType === "REGULAR_EARNINGS" ||
    entryType === "OVERTIME_EARNINGS" ||
    entryType === "UNPAID_LEAVE_DEDUCTION"
  ) {
    return "WAGE";
  }
  if (entryType === "PARTIAL_PAYMENT" || entryType === "SALARY_SETTLEMENT") {
    return "PAYMENT";
  }
  return "ADJUSTMENT";
}

function signedAmountForType(entryType: FinancialEntryType, raw: bigint): bigint {
  const abs = raw < 0n ? -raw : raw;
  if (abs === 0n) {
    throw new AppError("VALIDATION_ERROR", "Amount must be greater than zero.");
  }
  if (
    entryType === "DEDUCTION" ||
    entryType === "ADVANCE_REPAYMENT" ||
    entryType === "UNPAID_LEAVE_DEDUCTION" ||
    entryType === "PARTIAL_PAYMENT" ||
    entryType === "SALARY_SETTLEMENT"
  ) {
    return -abs;
  }
  return abs;
}

function dayBefore(iso: string): string {
  const d = parseIsoDate(iso);
  d.setUTCDate(d.getUTCDate() - 1);
  return toIsoDate(d);
}

export async function createPayRate(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof createPayRateSchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:rates:write",
    "You do not have permission to create or modify pay rates.",
  );
  await requireCapability(
    prisma,
    actor.organizationId,
    "payroll",
    "add a pay rate",
  );

  const data = createPayRateSchema.parse(input);
  const amountMinor = parseAmountMinor(data.amountMinor);
  if (amountMinor <= 0n) {
    throw new AppError("VALIDATION_ERROR", "Pay rate must be greater than zero.");
  }
  if (data.effectiveTo && data.effectiveTo < data.effectiveFrom) {
    throw new AppError(
      "VALIDATION_ERROR",
      "End date cannot be earlier than start date.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [org, employee, existingRates] = await Promise.all([
      tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { currency: true },
      }),
      tx.employee.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.employeeId,
          },
        },
        select: { id: true, fullName: true },
      }),
      tx.employeePayRate.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: data.employeeId,
        },
        orderBy: { effectiveFrom: "asc" },
      }),
    ]);

    if (!employee) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }

    const currency = data.currency ?? org?.currency ?? "INR";
    const effTo = data.effectiveTo ?? null;

    // Optionally close an earlier open-ended rate on the day before this new rate begins.
    for (const r of existingRates) {
      const rFrom = toIsoDate(r.effectiveFrom);
      const rTo = r.effectiveTo ? toIsoDate(r.effectiveTo) : null;
      if (!dateRangesOverlap(rFrom, rTo, data.effectiveFrom, effTo)) continue;

      if (data.supersedeOpenEnded && rTo === null && rFrom < data.effectiveFrom) {
        await tx.employeePayRate.update({
          where: { id: r.id },
          data: { effectiveTo: parseIsoDate(dayBefore(data.effectiveFrom)) },
        });
        continue;
      }

      throw new AppError(
        "CONFLICT",
        `Pay rate overlaps an existing rate (${rFrom} to ${rTo ?? "ongoing"}). Choose a non-overlapping effective date.`,
      );
    }

    const created = await tx.employeePayRate.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        rateType: data.rateType as PayRateType,
        amountMinor,
        currency,
        overtimeMultiplierBps: data.overtimeMultiplierBps,
        standardDailyMinutes: data.standardDailyMinutes,
        prorationMethod: data.prorationMethod as ProrationMethod,
        roundingRule: data.roundingRule,
        effectiveFrom: parseIsoDate(data.effectiveFrom),
        effectiveTo: effTo ? parseIsoDate(effTo) : null,
        reason: data.reason,
        createdByUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.rate_created",
      entityType: "employee_pay_rate",
      entityId: created.id,
      metadata: {
        employeeId: data.employeeId,
        rateType: data.rateType,
        amountMinor: amountMinor.toString(),
        currency,
        effectiveFrom: data.effectiveFrom,
        effectiveTo: effTo,
        reason: data.reason,
      },
      correlationId,
    });

    return serializePayRate(created);
  });
}

export async function listPayRatesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:rates:read",
    "You do not have permission to view pay rate history.",
  );

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const rows = await tx.employeePayRate.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(employeeId ? { employeeId } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            primaryWorkplace: { select: { name: true } },
          },
        },
        createdBy: { select: { displayName: true } },
      },
      orderBy: [{ employeeId: "asc" }, { effectiveFrom: "desc" }],
    });

    return rows.map((r) => ({
      ...serializePayRate(r),
      employee: {
        id: r.employee.id,
        employeeCode: r.employee.employeeCode,
        fullName: r.employee.fullName,
        workplaceName: r.employee.primaryWorkplace.name,
      },
      createdByName: r.createdBy?.displayName ?? null,
    }));
  });
}

export async function createFinancialLedgerEntry(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof createLedgerEntrySchema>,
  correlationId?: string,
) {
  assertPermission(
    actor.role,
    "payroll:ledger:write",
    "You do not have permission to record financial adjustments or payments.",
  );
  await requireCapability(
    prisma,
    actor.organizationId,
    "payroll",
    "record a payroll adjustment or payment",
  );

  const data = createLedgerEntrySchema.parse(input);
  const entryType = data.entryType as FinancialEntryType;
  const entryClass = entryClassForType(entryType);
  const signedAmountMinor = signedAmountForType(
    entryType,
    parseAmountMinor(data.amountMinor),
  );

  if (data.periodStart && data.periodEnd && data.periodEnd < data.periodStart) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Period end date cannot be earlier than period start date.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    // Idempotency check: retrying with the exact same idempotencyKey returns the existing row!
    const existing = await tx.employeeFinancialLedgerEntry.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: actor.organizationId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (existing) {
      return {
        entry: serializeLedgerEntry(existing),
        duplicate: true,
      };
    }

    const [org, employee] = await Promise.all([
      tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { currency: true },
      }),
      tx.employee.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.employeeId,
          },
        },
        select: { id: true },
      }),
    ]);

    if (!employee) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }

    const currency = data.currency ?? org?.currency ?? "INR";

    const created = await tx.employeeFinancialLedgerEntry.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        entryClass,
        entryType,
        amountMinor: signedAmountMinor,
        currency,
        effectiveDate: parseIsoDate(data.effectiveDate),
        periodStart: data.periodStart ? parseIsoDate(data.periodStart) : null,
        periodEnd: data.periodEnd ? parseIsoDate(data.periodEnd) : null,
        description: data.description,
        reference: data.reference ?? null,
        sourceType: "manual",
        idempotencyKey: data.idempotencyKey,
        actorUserId: actor.userId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: `payroll.ledger_${entryType.toLowerCase()}`,
      entityType: "employee_financial_ledger_entry",
      entityId: created.id,
      metadata: {
        employeeId: data.employeeId,
        entryClass,
        entryType,
        amountMinor: signedAmountMinor.toString(),
        currency,
        reference: data.reference ?? null,
      },
      correlationId,
    });

    return {
      entry: serializeLedgerEntry(created),
      duplicate: false,
    };
  });
}

export async function listLedgerForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  options?: { employeeId?: string; periodStart?: string; periodEnd?: string },
) {
  const canReadAll = hasPermission(actor.role, "payroll:ledger:read:all");
  const canReadSelf = hasPermission(actor.role, "payroll:ledger:read:self");
  if (!canReadAll && !canReadSelf) {
    throw new AppError("FORBIDDEN", "You cannot view financial ledger records.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    let targetEmployeeId = options?.employeeId;

    if (!canReadAll) {
      const own = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!own) return [];
      if (targetEmployeeId && targetEmployeeId !== own.id) {
        throw new AppError(
          "FORBIDDEN",
          "You can only view your own salary ledger.",
        );
      }
      targetEmployeeId = own.id;
    }

    const where: Prisma.EmployeeFinancialLedgerEntryWhereInput = {
      organizationId: actor.organizationId,
      ...(targetEmployeeId ? { employeeId: targetEmployeeId } : {}),
      ...(options?.periodStart && options?.periodEnd
        ? {
            OR: [
              {
                periodStart: { lte: parseIsoDate(options.periodEnd) },
                periodEnd: { gte: parseIsoDate(options.periodStart) },
              },
              {
                periodStart: null,
                effectiveDate: {
                  gte: parseIsoDate(options.periodStart),
                  lte: parseIsoDate(options.periodEnd),
                },
              },
            ],
          }
        : {}),
    };

    const rows = await tx.employeeFinancialLedgerEntry.findMany({
      where,
      include: {
        employee: {
          select: { id: true, employeeCode: true, fullName: true },
        },
        actor: { select: { displayName: true } },
      },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
      take: 250,
    });

    return rows.map((r) => ({
      ...serializeLedgerEntry(r),
      employee: r.employee,
      actorName: r.actor?.displayName ?? null,
    }));
  });
}

function parseUnpaidCountedDates(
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
          : 100;
      out.push({
        date: (item as { date: string }).date,
        fractionHundredths: fraction,
      });
    }
  }
  return out;
}

export interface SerializedPayPreview {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workplaceName: string;
  rateSummary: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  periodCalendarDays: number;
  eligibleDays: number;
  regularMinutesTotal: number;
  approvedOvertimeMinutesTotal: number;
  unpaidLeaveHundredths: number;
  lines: Array<{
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
  }>;
  totals: {
    earnedMinor: string;
    adjustmentsNetMinor: string;
    additionsMinor: string;
    deductionsMinor: string;
    advanceRepaymentsMinor: string;
    advancesDisbursedInPeriodMinor: string;
    advanceOutstandingMinor: string;
    netPayableMinor: string;
    paymentsMinor: string;
    remainingDuesMinor: string;
  };
}

function serializePreview(
  preview: PayPreviewResult,
  meta: {
    employeeCode: string;
    employeeName: string;
    workplaceName: string;
    rateSummary: string;
  },
): SerializedPayPreview {
  return {
    ...preview,
    ...meta,
    lines: preview.lines.map((l) => ({
      ...l,
      amountMinor: l.amountMinor.toString(),
    })),
    totals: {
      earnedMinor: preview.totals.earnedMinor.toString(),
      adjustmentsNetMinor: preview.totals.adjustmentsNetMinor.toString(),
      additionsMinor: preview.totals.additionsMinor.toString(),
      deductionsMinor: preview.totals.deductionsMinor.toString(),
      advanceRepaymentsMinor: preview.totals.advanceRepaymentsMinor.toString(),
      advancesDisbursedInPeriodMinor:
        preview.totals.advancesDisbursedInPeriodMinor.toString(),
      advanceOutstandingMinor: preview.totals.advanceOutstandingMinor.toString(),
      netPayableMinor: preview.totals.netPayableMinor.toString(),
      paymentsMinor: preview.totals.paymentsMinor.toString(),
      remainingDuesMinor: preview.totals.remainingDuesMinor.toString(),
    },
  };
}

export async function previewPayrollForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof previewPeriodSchema>,
): Promise<{
  periodStart: string;
  periodEnd: string;
  currency: string;
  employees: SerializedPayPreview[];
  summary: {
    totalEarnedMinor: string;
    totalAdjustmentsNetMinor: string;
    totalPaymentsMinor: string;
    totalAdvanceOutstandingMinor: string;
    totalRemainingDuesMinor: string;
  };
}> {
  assertPermission(
    actor.role,
    "payroll:preview",
    "You do not have permission to preview payroll calculations.",
  );

  const data = previewPeriodSchema.parse(input);
  if (data.periodEnd < data.periodStart) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Period end date cannot be earlier than period start date.",
    );
  }

  const pStart = parseIsoDate(data.periodStart);
  const pEnd = parseIsoDate(data.periodEnd);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [org, employees, rates, dailyRecords, approvedUnpaidLeaves, ledgerEntries] =
      await Promise.all([
        tx.organization.findUnique({
          where: { id: actor.organizationId },
          select: { currency: true },
        }),
        tx.employee.findMany({
          where: {
            organizationId: actor.organizationId,
            ...(data.employeeId ? { id: data.employeeId } : {}),
            status: "ACTIVE",
          },
          include: { primaryWorkplace: { select: { name: true } } },
          orderBy: { fullName: "asc" },
        }),
        tx.employeePayRate.findMany({
          where: {
            organizationId: actor.organizationId,
            ...(data.employeeId ? { employeeId: data.employeeId } : {}),
          },
          orderBy: { effectiveFrom: "asc" },
        }),
        tx.attendanceDailyRecord.findMany({
          where: {
            organizationId: actor.organizationId,
            ...(data.employeeId ? { employeeId: data.employeeId } : {}),
            workDate: { gte: pStart, lte: pEnd },
          },
          select: {
            id: true,
            employeeId: true,
            workDate: true,
            status: true,
            isIncomplete: true,
            payableRegularMinutes: true,
            payableOvertimeMinutes: true,
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            organizationId: actor.organizationId,
            ...(data.employeeId ? { employeeId: data.employeeId } : {}),
            status: "APPROVED",
            startDate: { lte: pEnd },
            endDate: { gte: pStart },
            leaveType: { isPaid: false },
          },
          include: { leaveType: { select: { name: true } } },
        }),
        tx.employeeFinancialLedgerEntry.findMany({
          where: {
            organizationId: actor.organizationId,
            ...(data.employeeId ? { employeeId: data.employeeId } : {}),
          },
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
        }),
      ]);

    const orgCurrency = org?.currency ?? "INR";

    const previews: SerializedPayPreview[] = [];
    let totalEarned = 0n;
    let totalAdj = 0n;
    let totalPay = 0n;
    let totalAdvOut = 0n;
    let totalDues = 0n;

    for (const emp of employees) {
      const empRates = rates
        .filter((r) => r.employeeId === emp.id)
        .map((r) => ({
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
        }));

      const empAtt = dailyRecords
        .filter((d) => d.employeeId === emp.id)
        .map((d) => ({
          workDate: toIsoDate(d.workDate),
          status: d.status,
          isIncomplete: d.isIncomplete,
          payableRegularMinutes: d.payableRegularMinutes,
          payableOvertimeMinutes: d.payableOvertimeMinutes,
          sourceId: d.id,
        }));

      const empUnpaid: UnpaidLeaveDayInput[] = [];
      for (const lr of approvedUnpaidLeaves) {
        if (lr.employeeId !== emp.id) continue;
        for (const cd of parseUnpaidCountedDates(lr.countedDates)) {
          if (cd.date >= data.periodStart && cd.date <= data.periodEnd) {
            empUnpaid.push({
              date: cd.date,
              fractionHundredths: cd.fractionHundredths,
              leaveRequestId: lr.id,
              leaveTypeName: lr.leaveType.name,
            });
          }
        }
      }

      const empAllLedger = ledgerEntries
        .filter((e) => e.employeeId === emp.id)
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
        }));

      const empPeriodLedger = empAllLedger.filter((e) => {
        if (e.periodStart && e.periodEnd) {
          return dateRangesOverlap(
            e.periodStart,
            e.periodEnd,
            data.periodStart,
            data.periodEnd,
          );
        }
        return (
          e.effectiveDate >= data.periodStart && e.effectiveDate <= data.periodEnd
        );
      });

      const empAdvances = empAllLedger.filter(
        (e) =>
          e.entryType === "ADVANCE_DISBURSED" ||
          e.entryType === "ADVANCE_REPAYMENT",
      );

      // Include employees who have a pay rate OR any ledger entry in the period.
      if (empRates.length === 0 && empPeriodLedger.length === 0) continue;

      const calc = calculateEmployeePayPreview({
        employeeId: emp.id,
        currency: orgCurrency,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        joinDate: toIsoDate(emp.joinDate),
        exitDate: emp.exitDate ? toIsoDate(emp.exitDate) : null,
        rates: empRates,
        attendanceRecords: empAtt,
        unpaidLeaveDays: empUnpaid,
        periodLedgerEntries: empPeriodLedger,
        allAdvanceEntries: empAdvances,
      });

      const activeRatesInPeriod = empRates.filter((r) =>
        dateRangesOverlap(
          r.effectiveFrom,
          r.effectiveTo,
          data.periodStart,
          data.periodEnd,
        ),
      );
      const rateSummary =
        activeRatesInPeriod.length === 0
          ? "No active rate in period"
          : activeRatesInPeriod.length > 1
            ? `${activeRatesInPeriod.length} rates (mid-period change)`
            : activeRatesInPeriod[0]!.rateType === "MONTHLY"
              ? "Monthly salary"
              : "Hourly rate";

      previews.push(
        serializePreview(calc, {
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          workplaceName: emp.primaryWorkplace.name,
          rateSummary,
        }),
      );

      totalEarned += calc.totals.earnedMinor;
      totalAdj += calc.totals.adjustmentsNetMinor;
      totalPay += calc.totals.paymentsMinor;
      totalAdvOut += calc.totals.advanceOutstandingMinor;
      totalDues += calc.totals.remainingDuesMinor;
    }

    return {
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
      currency: orgCurrency,
      employees: previews,
      summary: {
        totalEarnedMinor: totalEarned.toString(),
        totalAdjustmentsNetMinor: totalAdj.toString(),
        totalPaymentsMinor: totalPay.toString(),
        totalAdvanceOutstandingMinor: totalAdvOut.toString(),
        totalRemainingDuesMinor: totalDues.toString(),
      },
    };
  });
}

function serializePayRate(r: {
  id: string;
  employeeId: string;
  rateType: PayRateType;
  amountMinor: bigint;
  currency: string;
  overtimeMultiplierBps: number;
  standardDailyMinutes: number;
  prorationMethod: ProrationMethod;
  roundingRule: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  reason: string;
  createdAt: Date;
}) {
  return {
    id: r.id,
    employeeId: r.employeeId,
    rateType: r.rateType,
    amountMinor: r.amountMinor.toString(),
    currency: r.currency,
    overtimeMultiplierBps: r.overtimeMultiplierBps,
    standardDailyMinutes: r.standardDailyMinutes,
    prorationMethod: r.prorationMethod,
    roundingRule: r.roundingRule,
    effectiveFrom: toIsoDate(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? toIsoDate(r.effectiveTo) : null,
    reason: r.reason,
    createdAt: r.createdAt.toISOString(),
  };
}

function serializeLedgerEntry(e: {
  id: string;
  employeeId: string;
  entryClass: FinancialEntryClass;
  entryType: FinancialEntryType;
  amountMinor: bigint;
  currency: string;
  effectiveDate: Date;
  periodStart: Date | null;
  periodEnd: Date | null;
  description: string;
  reference: string | null;
  sourceType: string | null;
  sourceId: string | null;
  idempotencyKey: string;
  createdAt: Date;
}) {
  return {
    id: e.id,
    employeeId: e.employeeId,
    entryClass: e.entryClass,
    entryType: e.entryType,
    amountMinor: e.amountMinor.toString(),
    currency: e.currency,
    effectiveDate: toIsoDate(e.effectiveDate),
    periodStart: e.periodStart ? toIsoDate(e.periodStart) : null,
    periodEnd: e.periodEnd ? toIsoDate(e.periodEnd) : null,
    description: e.description,
    reference: e.reference,
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    idempotencyKey: e.idempotencyKey,
    createdAt: e.createdAt.toISOString(),
  };
}
