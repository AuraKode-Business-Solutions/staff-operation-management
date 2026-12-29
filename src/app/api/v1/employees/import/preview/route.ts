import { z } from "zod";
import { previewEmployeeCsvImport } from "@/modules/directory/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const previewSchema = z.object({
  csv: z.string().min(1, "CSV content is required.").max(1_000_000),
});

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("employee:import", request.headers);
    const body = previewSchema.parse(await request.json());
    const preview = await previewEmployeeCsvImport(getPrisma(), actor, body.csv);
    return jsonOk(preview, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
