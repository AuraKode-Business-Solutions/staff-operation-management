import { removeAlternateWorkplace } from "@/modules/workplaces/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission(
      "workplace:alternate:manage",
      request.headers,
    );
    const { id } = await context.params;
    const result = await removeAlternateWorkplace(
      getPrisma(),
      actor,
      id,
      correlationId,
    );
    return jsonOk(result, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
