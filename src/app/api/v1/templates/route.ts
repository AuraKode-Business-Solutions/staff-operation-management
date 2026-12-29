import { STARTER_TEMPLATE_LIST } from "@/modules/templates/catalog";
import { requirePermission } from "@/server/auth-context";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    await requirePermission("template:manage", request.headers);
    return jsonOk({ templates: STARTER_TEMPLATE_LIST }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
