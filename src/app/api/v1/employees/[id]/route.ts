import {
  getEmployeeByIdForActor,
  updateEmployee,
  updateEmployeeSchema,
} from "@/modules/directory/service";
import { requireOrgContext, requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requireOrgContext(request.headers);
    const { id } = await context.params;
    const employee = await getEmployeeByIdForActor(getPrisma(), actor, id);
    if (!employee) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }
    return jsonOk({ employee }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("employee:write", request.headers);
    const { id } = await context.params;
    const body = updateEmployeeSchema.parse(await request.json());
    const employee = await updateEmployee(
      getPrisma(),
      actor,
      id,
      body,
      correlationId,
    );
    return jsonOk({ employee }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
