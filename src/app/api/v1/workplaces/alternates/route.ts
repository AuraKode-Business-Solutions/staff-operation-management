import {
  assignAlternateWorkplace,
  assignAlternateWorkplaceSchema,
  listAlternateWorkplacesForActor,
} from "@/modules/workplaces/service";
import { requireOrgContext, requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requireOrgContext(request.headers);
    const url = new URL(request.url);
    const employeeId = url.searchParams.get("employeeId") ?? undefined;
    const alternates = await listAlternateWorkplacesForActor(
      getPrisma(),
      actor,
      employeeId,
    );
    return jsonOk({ alternates }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission(
      "workplace:alternate:manage",
      request.headers,
    );
    const body = assignAlternateWorkplaceSchema.parse(await request.json());
    const alternate = await assignAlternateWorkplace(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ alternate }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
