import { ingestPosAttendanceBatch } from "@/modules/pos/service";
import { getPrisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const apiKey = request.headers.get("x-pos-api-key")?.trim() ?? "";
    if (!apiKey) {
      throw new AppError("UNAUTHORIZED", "Missing x-pos-api-key header.");
    }
    const provider =
      request.headers.get("x-pos-provider")?.trim() || "SANDBOX_POS";
    const rawBody = await request.json();
    const result = await ingestPosAttendanceBatch(
      getPrisma(),
      apiKey,
      rawBody,
      provider,
      correlationId,
    );
    return jsonOk(result, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
