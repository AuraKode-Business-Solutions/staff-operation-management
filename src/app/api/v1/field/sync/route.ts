import { offlineSyncSchema, recordVisitEvent } from "@/modules/field/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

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
    const data = offlineSyncSchema.parse(await request.json());
    const results = [];

    for (const item of data.events) {
      try {
        const res = await recordVisitEvent(
          getPrisma(),
          actor,
          item.visitId,
          {
            ...item,
            isOfflineSync: true,
          },
          correlationId,
        );
        results.push({
          clientEventId: item.clientEventId,
          visitId: item.visitId,
          duplicate: res.duplicate,
          verificationStatus: res.verificationStatus,
          conflictCode: "conflictCode" in res ? res.conflictCode : null,
          reason: res.reason,
          receivedAtUtc: res.event.receivedAtUtc.toISOString(),
          capturedAtUtc: res.event.capturedAtUtc.toISOString(),
        });
      } catch (err) {
        results.push({
          clientEventId: item.clientEventId,
          visitId: item.visitId,
          duplicate: false,
          verificationStatus: "NEEDS_REVIEW" as const,
          conflictCode: "SYNC_ERROR",
          reason:
            err instanceof Error
              ? err.message
              : "Could not sync visit action cleanly; needs manager review.",
          receivedAtUtc: new Date().toISOString(),
          capturedAtUtc: item.capturedAtUtc ?? new Date().toISOString(),
        });
      }
    }

    return jsonOk({ results }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
