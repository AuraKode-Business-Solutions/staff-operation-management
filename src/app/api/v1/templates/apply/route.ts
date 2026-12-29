import {
  applyTemplateSchema,
  applyTemplateToOrganization,
} from "@/modules/templates/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("template:manage", request.headers);
    const body = applyTemplateSchema.parse(await request.json());
    const result = await applyTemplateToOrganization(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk(result, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
