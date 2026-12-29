import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { buildHealthReport } from "@/modules/health/service";

export const dynamic = "force-dynamic";

export function GET() {
  const correlationId = randomUUID();
  return NextResponse.json(buildHealthReport(), {
    status: 200,
    headers: {
      "x-correlation-id": correlationId,
      "cache-control": "no-store",
    },
  });
}
