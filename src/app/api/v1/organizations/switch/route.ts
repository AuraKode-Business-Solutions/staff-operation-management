import { z } from "zod";
import { switchActiveOrganization } from "@/modules/organizations/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const switchSchema = z.object({
  organizationId: z.string().uuid(),
});

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    const body = switchSchema.parse(await request.json());
    const active = await switchActiveOrganization(
      getPrisma(),
      {
        userId: ctx.userId,
        sessionId: ctx.sessionId,
        organizationId: body.organizationId,
      },
      correlationId,
    );
    return jsonOk({ active }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
