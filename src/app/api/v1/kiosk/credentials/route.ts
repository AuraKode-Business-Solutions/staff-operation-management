import {
  setEmployeeCredentialSchema,
  setEmployeeKioskCredential,
} from "@/modules/kiosk/service";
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
    const body = setEmployeeCredentialSchema.parse(await request.json());
    const credential = await setEmployeeKioskCredential(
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
    return jsonOk({ credential }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
