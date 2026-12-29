import {
  updatePolicyDraft,
  updatePolicyDraftSchema,
} from "@/modules/policies/service";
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
    const actor = await requirePermission("policy:write", request.headers);
    const { id } = await context.params;
    const body = updatePolicyDraftSchema.parse(await request.json());
    const policy = await updatePolicyDraft(
      getPrisma(),
      actor,
      id,
      body,
      correlationId,
    );
    return jsonOk({ policy }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
