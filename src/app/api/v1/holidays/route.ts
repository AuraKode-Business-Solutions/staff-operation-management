import {
  createHoliday,
  createHolidaySchema,
  listHolidaysForActor,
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
    const url = new URL(request.url);
    const holidays = await listHolidaysForActor(getPrisma(), actor, {
      workplaceId: url.searchParams.get("workplaceId"),
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });
    return jsonOk({ holidays }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = toActor(await requireSessionContext(request.headers));
    const body = createHolidaySchema.parse(await request.json());
    const holiday = await createHoliday(getPrisma(), actor, body, correlationId);
    return jsonOk({ holiday }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
