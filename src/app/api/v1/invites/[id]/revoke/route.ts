import { revokeInvite } from "@/modules/invites/service";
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
    const actor = await requirePermission("invite:manage", request.headers);
    const { id } = await context.params;
    const invite = await revokeInvite(getPrisma(), actor, id, correlationId);
    return jsonOk({ invite }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
