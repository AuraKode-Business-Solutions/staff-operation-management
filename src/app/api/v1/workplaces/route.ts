import {
  createWorkplace,
  createWorkplaceSchema,
  listWorkplacesForActor,
} from "@/modules/organizations/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("branch:read", request.headers);
    const workplaces = await listWorkplacesForActor(getPrisma(), actor);
    return jsonOk({ workplaces }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("branch:write", request.headers);
    const body = createWorkplaceSchema.parse(await request.json());
    const workplace = await createWorkplace(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ workplace }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
