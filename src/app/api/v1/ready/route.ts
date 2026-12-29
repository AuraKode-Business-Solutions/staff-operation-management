import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { checkReadiness } from "@/modules/health/service";
import { getPrisma } from "@/server/db";
import { toErrorEnvelope } from "@/server/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  const correlationId = randomUUID();
  try {
    const prisma = getPrisma();
    const report = await checkReadiness(prisma);
    const httpStatus = report.status === "unavailable" ? 503 : 200;

    return NextResponse.json(report, {
      status: httpStatus,
      headers: {
        "x-correlation-id": correlationId,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, correlationId);
    return NextResponse.json(body, {
      status,
      headers: {
        "x-correlation-id": correlationId,
        "cache-control": "no-store",
      },
    });
  }
}
