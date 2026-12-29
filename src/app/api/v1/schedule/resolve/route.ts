import { resolvePublishedShiftForAttendance } from "@/modules/rosters/service";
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
    const employeeId = url.searchParams.get("employeeId");
    const date = url.searchParams.get("date");
    if (!employeeId || !date) {
      throw new AppError(
        "VALIDATION_ERROR",
        "employeeId and date (YYYY-MM-DD) are required.",
      );
    }
    const revRaw = url.searchParams.get("revisionNumber");
    const result = await resolvePublishedShiftForAttendance(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      {
        employeeId,
        date,
        timestampUtc: url.searchParams.get("timestampUtc"),
        revisionNumber: revRaw ? Number(revRaw) : null,
        rosterId: url.searchParams.get("rosterId"),
      },
    );
    return jsonOk(result, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
