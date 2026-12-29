import type { AccountStatus } from "@prisma/client";
import {
  createEmployee,
  createEmployeeSchema,
  listEmployeesForActor,
} from "@/modules/directory/service";
import { requireOrgContext, requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requireOrgContext(request.headers);
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const status: AccountStatus | undefined =
      statusParam === "ACTIVE" || statusParam === "INACTIVE" || statusParam === "INVITED"
        ? statusParam
        : undefined;
    const workplaceId = url.searchParams.get("workplaceId") ?? undefined;
    const search = url.searchParams.get("search") ?? undefined;

    const employees = await listEmployeesForActor(getPrisma(), actor, {
      status,
      workplaceId,
      search,
    });
    return jsonOk({ employees }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("employee:write", request.headers);
    const body = createEmployeeSchema.parse(await request.json());
    const employee = await createEmployee(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ employee }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
