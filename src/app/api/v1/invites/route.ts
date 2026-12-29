import {
  createInvite,
  createInviteSchema,
  listInvitesForActor,
} from "@/modules/invites/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("invite:manage", request.headers);
    const invites = await listInvitesForActor(getPrisma(), actor);
    return jsonOk({ invites }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("invite:manage", request.headers);
    const body = createInviteSchema.parse(await request.json());
    const result = await createInvite(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk(result, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
