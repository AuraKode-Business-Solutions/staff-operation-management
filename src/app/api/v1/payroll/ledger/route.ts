import {
  createFinancialLedgerEntry,
  createLedgerEntrySchema,
  listLedgerForActor,
} from "@/modules/payroll/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const url = new URL(request.url);
    const employeeId = url.searchParams.get("employeeId") ?? undefined;
    const periodStart = url.searchParams.get("periodStart") ?? undefined;
    const periodEnd = url.searchParams.get("periodEnd") ?? undefined;

    const entries = await listLedgerForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      { employeeId, periodStart, periodEnd },
    );
    return jsonOk({ entries }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const body = createLedgerEntrySchema.parse(await request.json());
    const result = await createFinancialLedgerEntry(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      body,
      correlationId,
    );
    return jsonOk(result, correlationId, result.duplicate ? 200 : 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
