import {
  createLeaveType,
  createLeaveTypeSchema,
  listLeaveTypes,
  updateLeaveType,
  updateLeaveTypeSchema,
} from "@/modules/leave/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";
import { z } from "zod";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const types = await listLeaveTypes(getPrisma(), {
      userId: ctx.userId,
      organizationId: ctx.activeMembership.organizationId,
      role: ctx.activeMembership.role,
      workplaceId: ctx.activeMembership.workplaceId,
    });
    return jsonOk({ leaveTypes: types }, correlationId);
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
    const body = createLeaveTypeSchema.parse(await request.json());
    const created = await createLeaveType(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      body,
      correlationId,
    );
    return jsonOk({ leaveType: created }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

const patchBodySchema = updateLeaveTypeSchema.extend({
  id: z.string().uuid(),
});

export async function PATCH(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const { id, ...rest } = patchBodySchema.parse(await request.json());
    const updated = await updateLeaveType(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      id,
      rest,
      correlationId,
    );
    return jsonOk({ leaveType: updated }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
