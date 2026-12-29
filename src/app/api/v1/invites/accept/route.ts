import { z } from "zod";
import { acceptInviteByToken } from "@/modules/invites/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const acceptSchema = z.object({
  token: z.string().trim().min(10, "Invite token is required."),
});

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    const body = acceptSchema.parse(await request.json());
    const result = await acceptInviteByToken(
      getPrisma(),
      {
        rawToken: body.token,
        userId: ctx.userId,
        userEmail: ctx.email,
        sessionId: ctx.sessionId,
      },
      correlationId,
    );
    return jsonOk(result, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
