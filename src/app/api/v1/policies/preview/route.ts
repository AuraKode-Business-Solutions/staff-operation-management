import {
  previewPolicyQuerySchema,
  previewResolvedPolicyForActor,
} from "@/modules/policies/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("policy:read", request.headers);
    const body = previewPolicyQuerySchema.parse(await request.json());
    const preview = await previewResolvedPolicyForActor(
      getPrisma(),
      actor,
      body,
    );
    return jsonOk(preview, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
