import {
  reviewAttendanceRequest,
  reviewAttendanceRequestSchema,
} from "@/modules/attendance/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(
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
    const body = reviewAttendanceRequestSchema.parse(await request.json());
    const result = await reviewAttendanceRequest(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      id,
      body,
      correlationId,
    );
    return jsonOk({ reviewRequest: result }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
