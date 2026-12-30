import { listAttendanceHistoryForActor } from "@/modules/attendance/service";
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
    const events = await listAttendanceHistoryForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      {
        workplaceId: url.searchParams.get("workplaceId"),
        employeeId: url.searchParams.get("employeeId"),
      },
    );
    return jsonOk({ events }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
