import {
  updateConfiguredWorkplace,
  updateWorkplacePhase3Schema,
} from "@/modules/workplaces/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("branch:write", request.headers);
    const { id } = await context.params;
    const body = updateWorkplacePhase3Schema.parse(await request.json());
    const workplace = await updateConfiguredWorkplace(
      getPrisma(),
      actor,
      id,
      body,
      correlationId,
    );
    return jsonOk({ workplace }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
