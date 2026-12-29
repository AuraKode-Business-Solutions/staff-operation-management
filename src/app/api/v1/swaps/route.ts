import {
  createShiftSwapRequest,
  createSwapRequestSchema,
  listSwapsForActor,
} from "@/modules/rosters/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

function toActor(ctx: Awaited<ReturnType<typeof requireSessionContext>>) {
  if (!ctx.activeMembership) {
    throw new AppError("FORBIDDEN", "Select an organization first.");
  }
  return {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };
}

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = toActor(await requireSessionContext(request.headers));
    const swaps = await listSwapsForActor(getPrisma(), actor);
    return jsonOk({ swaps }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = toActor(await requireSessionContext(request.headers));
    const body = createSwapRequestSchema.parse(await request.json());
    const swap = await createShiftSwapRequest(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ swap }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
