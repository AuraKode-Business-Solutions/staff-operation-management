import { NextResponse } from "next/server";
import type { AccountStatus } from "@prisma/client";
import { exportEmployeesCsvForActor } from "@/modules/directory/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("employee:export", request.headers);
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const status: AccountStatus | undefined =
      statusParam === "ACTIVE" || statusParam === "INACTIVE" || statusParam === "INVITED"
        ? statusParam
        : undefined;
    const workplaceId = url.searchParams.get("workplaceId") ?? undefined;

    const csv = await exportEmployeesCsvForActor(getPrisma(), actor, {
      status,
      workplaceId,
    });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="employees-${actor.membership.organizationSlug}.csv"`,
        "x-correlation-id": correlationId,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
