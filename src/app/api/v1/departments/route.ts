import {
  createDepartment,
  createDepartmentSchema,
  listDepartmentsForActor,
} from "@/modules/organizations/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("department:read", request.headers);
    const departments = await listDepartmentsForActor(getPrisma(), actor);
    return jsonOk({ departments }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("department:write", request.headers);
    const body = createDepartmentSchema.parse(await request.json());
    const department = await createDepartment(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ department }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
