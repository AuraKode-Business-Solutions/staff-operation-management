import { pairKioskDevice, pairKioskSchema } from "@/modules/kiosk/service";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const body = pairKioskSchema.parse(await request.json());
    const result = await pairKioskDevice(getPrisma(), body, correlationId);
    return jsonOk(result, correlationId, 200);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
