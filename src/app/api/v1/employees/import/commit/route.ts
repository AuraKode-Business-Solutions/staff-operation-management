import { z } from "zod";
import { commitEmployeeCsvImport } from "@/modules/directory/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

const commitSchema = z.object({
  csv: z.string().min(1).max(1_000_000),
  skipErrors: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("employee:import", request.headers);
    const body = commitSchema.parse(await request.json());
    const result = await commitEmployeeCsvImport(
      getPrisma(),
      actor,
      body.csv,
      { skipErrors: body.skipErrors },
      correlationId,
    );
    return jsonOk(result, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
