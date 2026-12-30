import {
  getPayableTimeInputs,
  listDailyRecordsForActor,
} from "@/modules/attendance/hours-service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const actor = {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    };
    const url = new URL(request.url);
    if (url.searchParams.get("payable") === "true") {
      const payable = await getPayableTimeInputs(getPrisma(), actor, {
        fromDate: url.searchParams.get("from") ?? undefined,
        toDate: url.searchParams.get("to") ?? undefined,
      });
      return jsonOk(payable, correlationId);
    }

    const scopeParam = url.searchParams.get("scope") === "team" ? "team" : "self";
    const records = await listDailyRecordsForActor(getPrisma(), actor, {
      scope: scopeParam,
      workplaceId: url.searchParams.get("workplaceId"),
    });
    return jsonOk({ records }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
