import { z } from "zod";
import {
  getInboxSummaryForActor,
  markAllInboxReadForActor,
  markInboxItemReadForActor,
} from "@/modules/inbox/service";
import { requireSessionContext } from "@/server/auth-context";
import { handleCorsPreflight, withCorsHeaders } from "@/server/cors";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const markReadSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({
    entityType: z.enum([
      "leave_request",
      "attendance_review_request",
      "shift_swap_request",
    ]),
    entityId: z.string().min(1),
  }),
]);

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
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
    const prisma = getPrisma();
    const parsed = markReadSchema.parse(await request.json());

    const result =
      "all" in parsed
        ? await markAllInboxReadForActor(prisma, actor)
        : await markInboxItemReadForActor(prisma, actor, parsed);

    const summary = await getInboxSummaryForActor(prisma, actor);
    return withCorsHeaders(
      request,
      jsonOk({ ...result, ...summary }, correlationId),
    );
  } catch (err) {
    return withCorsHeaders(request, jsonError(err, correlationId));
  }
}
