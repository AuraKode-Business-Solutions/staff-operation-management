import {
  grantLeaveSchema,
  grantOrAdjustLeaveBalance,
  listLeaveBalancesForActor,
  runAccrualSchema,
  runMonthlyAccrual,
} from "@/modules/leave/service";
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
    const scope = url.searchParams.get("scope") === "team" ? "team" : "self";
    const employeeId = url.searchParams.get("employeeId") ?? undefined;
    const data = await listLeaveBalancesForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      { scope, employeeId },
    );
    return jsonOk(data, correlationId);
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
    const actor = {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    };
    const raw = (await request.json()) as Record<string, unknown>;
    if (raw.action === "run_accrual") {
      const parsed = runAccrualSchema.parse(raw);
      const result = await runMonthlyAccrual(
        getPrisma(),
        actor,
        parsed,
        correlationId,
      );
      return jsonOk(result, correlationId);
    }

    const parsed = grantLeaveSchema.parse(raw);
    const result = await grantOrAdjustLeaveBalance(
      getPrisma(),
      actor,
      parsed,
      correlationId,
    );
    return jsonOk(result, correlationId, result.deduplicated ? 200 : 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
