import { listFieldAdminData } from "@/modules/field/service";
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
    const dateFilter = new URL(request.url).searchParams.get("date") ?? undefined;
    const data = await listFieldAdminData(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) ? dateFilter : undefined,
    );
    return jsonOk(data, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
