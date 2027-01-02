/**
 * Phase 10 payroll-ready XLSX export built strictly from an immutable
 * finalized PayrollRunRevision + PayrollStatement snapshot.
 *
 * Uses ExcelJS with:
 * - Real numeric amount cells formatted `#,##0.00`
 * - Formula-injection sanitization on every user-entered string
 * - 3 sheets: Summary, Employee Breakdown (with SUM totals), and Line Trace
 */

import ExcelJS from "exceljs";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import { assertPermission, type ActorScope } from "../auth/permissions";
import type { SnapshotLineSerialized } from "./runs-service";

/** Neutralizes spreadsheet formula injection for untrusted user-entered text. */
export function safeExcelText(value: string | null | undefined): string {
  const s = value ?? "";
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

/** Converts exact integer minor units string (e.g. "1873125") to numeric major units (18731.25). */
function minorToNumber(minorStr: string | bigint): number {
  const v = typeof minorStr === "bigint" ? minorStr : BigInt(minorStr);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / 100n;
  const frac = abs % 100n;
  const num = Number(`${whole}.${String(frac).padStart(2, "0")}`);
  return neg ? -num : num;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtDaysHundredths(h: number): number {
  return Number((h / 100).toFixed(2));
}

function fmtHoursMinutes(m: number): number {
  return Number((m / 60).toFixed(2));
}

export async function generatePayrollExportXlsx(
  prisma: PrismaClient,
  actor: ActorScope,
  runId: string,
  requestedRevisionNumber?: number,
  correlationId?: string,
): Promise<{ buffer: Buffer; filename: string; revisionNumber: number }> {
  assertPermission(
    actor.role,
    "payroll:export",
    "You do not have permission to export payroll files.",
  );

  const payload = await withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [org, run] = await Promise.all([
      tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { name: true },
      }),
      tx.payrollRun.findUnique({
        where: {
          organizationId_id: { organizationId: actor.organizationId, id: runId },
        },
        include: {
          workplace: { select: { name: true } },
          revisions: {
            orderBy: { revisionNumber: "desc" },
            include: {
              reviewedBy: { select: { displayName: true } },
              approvedBy: { select: { displayName: true } },
              closedBy: { select: { displayName: true } },
            },
          },
        },
      }),
    ]);

    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
    if (run.revisions.length === 0) {
      throw new AppError(
        "CONFLICT",
        "Close and lock the payroll run before downloading the finalized Excel export.",
      );
    }

    const rev = requestedRevisionNumber
      ? run.revisions.find((r) => r.revisionNumber === requestedRevisionNumber)
      : run.revisions.find((r) => r.isCurrent) ?? run.revisions[0];

    if (!rev) {
      throw new AppError(
        "NOT_FOUND",
        `Finalized revision ${requestedRevisionNumber} was not found.`,
      );
    }

    const [statements, payments] = await Promise.all([
      tx.payrollStatement.findMany({
        where: {
          organizationId: actor.organizationId,
          revisionId: rev.id,
        },
        orderBy: [{ employeeCode: "asc" }, { employeeName: "asc" }],
      }),
      tx.employeeFinancialLedgerEntry.findMany({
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
        select: { employeeId: true, amountMinor: true, reference: true },
      }),
    ]);

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "payroll.export_xlsx",
      entityType: "payroll_run_revision",
      entityId: rev.id,
      metadata: {
        payrollRunId: run.id,
        revisionNumber: rev.revisionNumber,
        employeeCount: statements.length,
        netPayableMinor: rev.totalNetPayableMinor.toString(),
      },
      correlationId,
    });

    return {
      orgName: org?.name ?? "Organization",
      run,
      rev,
      statements,
      payments,
    };
  });

  const { orgName, run, rev, statements, payments } = payload;

  const wb = new ExcelJS.Workbook();
  wb.creator = "Staff Operations Platform";
  wb.created = new Date();

  const headerFill: ExcelJS.FillPattern = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1E1B4B" },
  };
  const headerFont: Partial<ExcelJS.Font> = {
    bold: true,
    color: { argb: "FFFFFFFF" },
    size: 11,
  };
  const moneyFmt = `#,##0.00`;

  // Precompute live reconciled payments per employee (approved netPayable stays frozen!)
  const paidByEmp = new Map<string, bigint>();
  let totalPaidMinor = 0n;
  for (const s of statements) {
    let empPaid = 0n;
    for (const p of payments) {
      if (p.employeeId !== s.employeeId) continue;
      empPaid += p.amountMinor < 0n ? -p.amountMinor : p.amountMinor;
    }
    paidByEmp.set(s.employeeId, empPaid);
    totalPaidMinor += empPaid;
  }

  // --- Sheet 1: Summary ---
  const summaryWs = wb.addWorksheet("Summary");
  summaryWs.columns = [
    { header: "Field", key: "field", width: 32 },
    { header: "Value", key: "value", width: 38 },
  ];
  summaryWs.getRow(1).eachCell((cell) => {
    cell.fill = headerFill;
    cell.font = headerFont;
  });

  const summaryMeta = rev.summarySnapshot as {
    scopeLabel?: string;
    previousRevisionNumber?: number | null;
    netPayableDeltaMinor?: string | null;
  };

  const metaRows: Array<[string, string | number]> = [
    ["Organization", safeExcelText(orgName)],
    ["Payroll Run", safeExcelText(run.label)],
    ["Scope", safeExcelText(summaryMeta.scopeLabel ?? run.workplace?.name ?? "All branches")],
    ["Period Start", toIsoDate(rev.periodStart)],
    ["Period End", toIsoDate(rev.periodEnd)],
    ["Revision Number", rev.revisionNumber],
    ["Revision Status", rev.isCurrent ? "Current finalized revision" : "Superseded historical revision"],
    ["Currency", rev.currency],
    ["Rounding Rule", rev.roundingRule],
    ["Timezone", rev.timezone],
    ["Employees Included", rev.employeeCount],
    ["Reviewed By", safeExcelText(rev.reviewedBy?.displayName ?? "—")],
    ["Approved By", safeExcelText(rev.approvedBy?.displayName ?? "—")],
    ["Closed By", safeExcelText(rev.closedBy?.displayName ?? "—")],
    ["Closed At (UTC)", rev.closedAt.toISOString()],
    ["Reopen Reason", safeExcelText(rev.reopenReason ?? "—")],
  ];
  for (const [f, v] of metaRows) summaryWs.addRow({ field: f, value: v });

  summaryWs.addRow({ field: "", value: "" });
  const reconRows: Array<[string, number]> = [
    ["Total Earned (Wages & OT)", minorToNumber(rev.totalEarnedMinor)],
    ["Total Adjustments (Net)", minorToNumber(rev.totalAdjustmentsNetMinor)],
    ["Approved Net Payable (Frozen)", minorToNumber(rev.totalNetPayableMinor)],
    ["Payments Recorded at Close", minorToNumber(rev.totalPaymentsAtCloseMinor)],
    ["Payments Recorded (Current Reconciliation)", minorToNumber(totalPaidMinor)],
    ["Remaining Balance (Net Payable - Paid)", minorToNumber(rev.totalNetPayableMinor - totalPaidMinor)],
    ["Advance Outstanding (Cumulative)", minorToNumber(rev.totalAdvanceOutstandingMinor)],
  ];
  if (summaryMeta.netPayableDeltaMinor) {
    reconRows.push([
      `Delta vs Revision ${summaryMeta.previousRevisionNumber}`,
      minorToNumber(summaryMeta.netPayableDeltaMinor),
    ]);
  }
  for (const [f, v] of reconRows) {
    const row = summaryWs.addRow({ field: f, value: v });
    row.getCell("value").numFmt = moneyFmt;
    row.getCell("field").font = { bold: f.includes("Approved Net Payable") || f.includes("Remaining Balance") };
    row.getCell("value").font = { bold: f.includes("Approved Net Payable") || f.includes("Remaining Balance") };
  }

  // --- Sheet 2: Employee Breakdown ---
  const empWs = wb.addWorksheet("Employee Breakdown");
  empWs.columns = [
    { header: "Code", key: "code", width: 12 },
    { header: "Employee Name", key: "name", width: 24 },
    { header: "Branch", key: "branch", width: 20 },
    { header: "Department", key: "dept", width: 18 },
    { header: "Rate Summary", key: "rateSummary", width: 26 },
    { header: "Period Start", key: "pStart", width: 13 },
    { header: "Period End", key: "pEnd", width: 13 },
    { header: "Eligible Days", key: "eligDays", width: 13 },
    { header: "Reg Hours", key: "regHrs", width: 11 },
    { header: "Approved OT Hours", key: "otHrs", width: 16 },
    { header: "Paid Leave Days", key: "paidLeave", width: 14 },
    { header: "Unpaid Leave Days", key: "unpaidLeave", width: 16 },
    { header: "Earned", key: "earned", width: 14 },
    { header: "Adjustments Net", key: "adjNet", width: 15 },
    { header: "Approved Net Payable", key: "netPayable", width: 19 },
    { header: "Payments Recorded", key: "paid", width: 17 },
    { header: "Remaining Balance", key: "remaining", width: 17 },
    { header: "Advance Outstanding", key: "advOut", width: 18 },
  ];
  empWs.getRow(1).eachCell((cell) => {
    cell.fill = headerFill;
    cell.font = headerFont;
  });

  const moneyCols = ["earned", "adjNet", "netPayable", "paid", "remaining", "advOut"];
  for (const s of statements) {
    const empPaid = paidByEmp.get(s.employeeId) ?? 0n;
    const empRemaining = s.netPayableMinor - empPaid;
    const row = empWs.addRow({
      code: safeExcelText(s.employeeCode),
      name: safeExcelText(s.employeeName),
      branch: safeExcelText(s.workplaceName),
      dept: safeExcelText(s.departmentName ?? "—"),
      rateSummary: safeExcelText(s.rateSummary),
      pStart: toIsoDate(s.periodStart),
      pEnd: toIsoDate(s.periodEnd),
      eligDays: s.eligibleDays,
      regHrs: fmtHoursMinutes(s.regularMinutesTotal),
      otHrs: fmtHoursMinutes(s.approvedOvertimeMinutesTotal),
      paidLeave: fmtDaysHundredths(s.paidLeaveHundredths),
      unpaidLeave: fmtDaysHundredths(s.unpaidLeaveHundredths),
      earned: minorToNumber(s.earnedMinor),
      adjNet: minorToNumber(s.adjustmentsNetMinor),
      netPayable: minorToNumber(s.netPayableMinor),
      paid: minorToNumber(empPaid),
      remaining: minorToNumber(empRemaining),
      advOut: minorToNumber(s.advanceOutstandingMinor),
    });
    for (const k of moneyCols) {
      row.getCell(k).numFmt = moneyFmt;
    }
  }

  if (statements.length > 0) {
    const lastDataRow = 1 + statements.length;
    const totalRow = empWs.addRow({
      code: "TOTAL",
      name: `${statements.length} employee(s)`,
      earned: { formula: `SUM(M2:M${lastDataRow})` },
      adjNet: { formula: `SUM(N2:N${lastDataRow})` },
      netPayable: { formula: `SUM(O2:O${lastDataRow})` },
      paid: { formula: `SUM(P2:P${lastDataRow})` },
      remaining: { formula: `SUM(Q2:Q${lastDataRow})` },
      advOut: { formula: `SUM(R2:R${lastDataRow})` },
    });
    totalRow.font = { bold: true };
    for (const k of moneyCols) {
      totalRow.getCell(k).numFmt = moneyFmt;
    }
  }

  // --- Sheet 3: Line Trace ---
  const traceWs = wb.addWorksheet("Line Trace");
  traceWs.columns = [
    { header: "Code", key: "code", width: 12 },
    { header: "Employee Name", key: "name", width: 24 },
    { header: "Category", key: "category", width: 14 },
    { header: "Entry Type", key: "entryType", width: 22 },
    { header: "Label", key: "label", width: 34 },
    { header: "Amount", key: "amount", width: 14 },
    { header: "Currency", key: "currency", width: 10 },
    { header: "Formula", key: "formula", width: 34 },
    { header: "Explanation", key: "explanation", width: 42 },
    { header: "Rounding", key: "rounding", width: 12 },
    { header: "Source IDs", key: "sourceIds", width: 32 },
  ];
  traceWs.getRow(1).eachCell((cell) => {
    cell.fill = headerFill;
    cell.font = headerFont;
  });

  for (const s of statements) {
    const lines = s.linesSnapshot as unknown as SnapshotLineSerialized[];
    for (const l of lines) {
      const row = traceWs.addRow({
        code: safeExcelText(s.employeeCode),
        name: safeExcelText(s.employeeName),
        category: l.category,
        entryType: l.entryType,
        label: safeExcelText(l.label),
        amount: minorToNumber(l.amountMinor),
        currency: l.currency,
        formula: safeExcelText(l.formula),
        explanation: safeExcelText(l.explanation),
        rounding: l.roundingRule ?? "—",
        sourceIds: safeExcelText((l.sourceIds ?? []).join(", ")),
      });
      row.getCell("amount").numFmt = moneyFmt;
    }
  }

  const rawBuffer = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(rawBuffer);
  const safePeriod = `${toIsoDate(rev.periodStart)}_${toIsoDate(rev.periodEnd)}`;
  const filename = `payroll-${safePeriod}-rev${rev.revisionNumber}.xlsx`;

  return { buffer, filename, revisionNumber: rev.revisionNumber };
}
