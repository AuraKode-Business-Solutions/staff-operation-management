import {
  publishPolicyDraft,
  publishPolicySchema,
} from "@/modules/policies/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("policy:publish", request.headers);
    const { id } = await context.params;
    const raw = await request.text();
    const body = raw ? publishPolicySchema.parse(JSON.parse(raw)) : {};
    const policy = await publishPolicyDraft(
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
