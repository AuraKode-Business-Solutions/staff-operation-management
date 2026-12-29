import {
  getOrganizationDetails,
  updateOrganizationSchema,
  updateOrganizationSettings,
} from "@/modules/organizations/service";
import { requireOrgContext, requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requireOrgContext(request.headers);
    const details = await getOrganizationDetails(getPrisma(), actor);
    return jsonOk(
      {
        ...details,
        role: actor.role,
        workplaceId: actor.workplaceId,
      },
      correlationId,
    );
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function PATCH(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("org:settings:write", request.headers);
    const body = updateOrganizationSchema.parse(await request.json());
    const organization = await updateOrganizationSettings(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ organization }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
