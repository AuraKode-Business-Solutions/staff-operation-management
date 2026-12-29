import { reactivateEmployee } from "@/modules/directory/service";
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
    const actor = await requirePermission(
      "employee:deactivate",
      request.headers,
    );
    const { id } = await context.params;
    const employee = await reactivateEmployee(
      getPrisma(),
      actor,
      id,
      correlationId,
    );
    return jsonOk({ employee }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
