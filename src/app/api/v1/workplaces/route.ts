import { listWorkplacesForActor } from "@/modules/organizations/service";
import {
  createConfiguredWorkplace,
  createWorkplacePhase3Schema,
} from "@/modules/workplaces/service";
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
    const body = createWorkplacePhase3Schema.parse(await request.json());
    const workplace = await createConfiguredWorkplace(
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
