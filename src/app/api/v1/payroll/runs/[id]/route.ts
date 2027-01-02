import { getPayrollRunDetailForActor } from "@/modules/payroll/runs-service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const { id } = await context.params;
    const revParam = new URL(request.url).searchParams.get("revision");
    const revNum = revParam ? Number.parseInt(revParam, 10) : undefined;
    if (revParam && (!Number.isInteger(revNum) || (revNum ?? 0) < 1)) {
      throw new AppError("VALIDATION_ERROR", "Revision must be a positive integer.");
    }
    const detail = await getPayrollRunDetailForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      id,
      revNum,
    );
    return jsonOk(detail, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
