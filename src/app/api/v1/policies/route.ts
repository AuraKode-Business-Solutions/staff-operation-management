import type { PolicyDomain, PolicyScopeType } from "@prisma/client";
import {
  createPolicyDraft,
  createPolicyDraftSchema,
  listPoliciesForActor,
} from "@/modules/policies/service";
import { requirePermission } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { createCorrelationId, jsonError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("policy:read", request.headers);
    const url = new URL(request.url);
    const domainParam = url.searchParams.get("domain");
    const statusParam = url.searchParams.get("status");
    const scopeParam = url.searchParams.get("scopeType");

    const domain =
      domainParam === "ATTENDANCE" ||
      domainParam === "LEAVE" ||
      domainParam === "PAYROLL"
        ? (domainParam as PolicyDomain)
        : undefined;
    const status =
      statusParam === "DRAFT" ||
      statusParam === "PUBLISHED" ||
      statusParam === "ARCHIVED"
        ? statusParam
        : undefined;
    const scopeType =
      scopeParam === "ORGANIZATION" ||
      scopeParam === "WORKPLACE" ||
      scopeParam === "DEPARTMENT" ||
      scopeParam === "EMPLOYEE" ||
      scopeParam === "SHIFT_ASSIGNMENT"
        ? (scopeParam as PolicyScopeType)
        : undefined;

    const policies = await listPoliciesForActor(getPrisma(), actor, {
      domain,
      status,
      scopeType,
    });
    return jsonOk({ policies }, correlationId);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = createCorrelationId(request);
  try {
    const actor = await requirePermission("policy:write", request.headers);
    const body = createPolicyDraftSchema.parse(await request.json());
    const policy = await createPolicyDraft(
      getPrisma(),
      actor,
      body,
      correlationId,
    );
    return jsonOk({ policy }, correlationId, 201);
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
