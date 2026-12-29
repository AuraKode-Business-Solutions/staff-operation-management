import { z } from "zod";
import {
  createOrganizationSchema,
  createOrganizationWithOwner,
} from "@/modules/organizations/service";
import { requireSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    return jsonOk(
      {
        activeOrganizationId: ctx.activeOrganizationId,
        activeMembership: ctx.activeMembership,
        memberships: ctx.memberships,
      },
      correlationId,
    );
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const ctx = await requireSessionContext(request.headers);
    const body = (await request.json()) as unknown;
    const parsed = createOrganizationSchema.parse(body);
    const org = await createOrganizationWithOwner(
      getPrisma(),
      parsed,
      { id: ctx.userId, sessionId: ctx.sessionId },
      correlationId,
    );
    return jsonOk({ organization: org }, correlationId, 201);
  } catch (err) {
    if (err instanceof SyntaxError) {
      return jsonError(
        new z.ZodError([
          { code: "custom", path: [], message: "Invalid JSON request body." },
        ]),
        correlationId,
      );
    }
    return jsonError(err, correlationId);
  }
}
