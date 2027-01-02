import { getMyPayForActor } from "@/modules/payroll/my-pay-service";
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
    // Explicitly reject any attempt to query another person's personal pay estimate via query string.
    const requestedEmpId = url.searchParams.get("employeeId");
    if (requestedEmpId && requestedEmpId !== ctx.activeLinkedEmployeeId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only view your own personal pay details.",
      );
    }

    const period = url.searchParams.get("period");
    const data = await getMyPayForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      period,
    );

    return jsonOk(data, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
