import {
  updateCapabilitiesSchema,
  updateOrganizationCapabilities,
} from "@/modules/organizations/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission(
      "org:capabilities:write",
      request.headers,
    );
    const body = updateCapabilitiesSchema.parse(await request.json());
    const capabilities = await updateOrganizationCapabilities(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk(
      {
        capabilities: capabilities.map((c) => ({
          key: c.capabilityKey,
          enabled: c.enabled,
          updatedAt: c.updatedAt,
        })),
      },
      correlationId,
    );
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
