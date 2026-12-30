import type { LeaveRequestStatus } from "@prisma/client";
import {
  createLeaveRequest,
  createLeaveRequestSchema,
  listLeaveRequestsForActor,
} from "@/modules/leave/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<string>([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "WITHDRAWN",
  "CANCEL_REQUESTED",
  "CANCELLED",
]);

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
    const url = new URL(request.url);
    const scope = url.searchParams.get("scope") === "team" ? "team" : "self";
    const statusParam = url.searchParams.get("status");
    const status =
      statusParam && ALLOWED_STATUSES.has(statusParam)
        ? (statusParam as LeaveRequestStatus)
        : undefined;

    const requests = await listLeaveRequestsForActor(
      getPrisma(),
      {
        userId: ctx.userId,
        organizationId: ctx.activeMembership.organizationId,
        role: ctx.activeMembership.role,
        workplaceId: ctx.activeMembership.workplaceId,
      },
      { scope, status },
    );
    return jsonOk({ requests }, correlationId);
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
    const body = createLeaveRequestSchema.parse(await request.json());
    const result = await createLeaveRequest(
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
    return jsonOk(result, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
