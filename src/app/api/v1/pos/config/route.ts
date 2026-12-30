import {
  createPosDeviceMapping,
  createPosEmployeeMapping,
  listPosConfigForActor,
  upsertPosDeviceMappingSchema,
  upsertPosEmployeeMappingSchema,
} from "@/modules/pos/service";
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
    const data = await listPosConfigForActor(getPrisma(), {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    });
    return jsonOk(data, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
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
    const raw = (await request.json()) as Record<string, unknown>;
    if (raw.kind === "employee") {
      const parsed = upsertPosEmployeeMappingSchema.parse(raw);
      const mapping = await createPosEmployeeMapping(getPrisma(), actor, parsed);
      return jsonOk({ mapping }, correlationId, 201);
    }
    const parsed = upsertPosDeviceMappingSchema.parse(raw);
    const result = await createPosDeviceMapping(getPrisma(), actor, parsed);
    return jsonOk(result, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
