import { listAuditEventsForActor } from "@/modules/audit/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("audit:read", request.headers);
    const url = new URL(request.url);
    const limitParam = url.searchParams.get("limit");
    const actionPrefix = url.searchParams.get("actionPrefix") ?? undefined;
    const events = await listAuditEventsForActor(getPrisma(), actor, {
      limit: limitParam ? Number(limitParam) : 100,
      actionPrefix,
    });
    return jsonOk({ events }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
