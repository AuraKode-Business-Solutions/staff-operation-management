import {
  previewTemplateApplication,
  previewTemplateSchema,
} from "@/modules/templates/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("template:manage", request.headers);
    const body = previewTemplateSchema.parse(await request.json());
    const preview = await previewTemplateApplication(
      getPrisma(),
      actor,
      body.templateKey,
    );
    return jsonOk(preview, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
