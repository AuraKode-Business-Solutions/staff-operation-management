import {
  applyRotationSchema,
  applyRotationToRoster,
  upsertAssignmentSchema,
  upsertShiftAssignment,
} from "@/modules/rosters/service";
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
    const actor = {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    };
    const { id } = await context.params;
    const raw = (await request.json()) as Record<string, unknown>;

    if (raw.mode === "rotation") {
      const parsed = applyRotationSchema.parse(raw);
      const result = await applyRotationToRoster(
        getPrisma(),
        actor,
        id,
        parsed,
        correlationId,
      );
      return jsonOk(result, correlationId, 201);
    }

    const parsed = upsertAssignmentSchema.parse(raw);
    const assignment = await upsertShiftAssignment(
      getPrisma(),
      actor,
      id,
      parsed,
      correlationId,
    );
    return jsonOk({ assignment }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
