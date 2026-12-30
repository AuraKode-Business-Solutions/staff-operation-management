import {
  kioskPunchSchema,
  submitOnlineKioskPunch,
} from "@/modules/kiosk/service";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token) {
      throw new AppError("UNAUTHORIZED", "Missing kiosk device token.");
    }
    const body = kioskPunchSchema.parse(await request.json());
    const result = await submitOnlineKioskPunch(
      getPrisma(),
      token,
      body,
      correlationId,
    );
    return jsonOk(result, correlationId, result.deduplicated ? 200 : 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
