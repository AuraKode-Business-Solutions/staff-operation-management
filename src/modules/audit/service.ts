/**
 * Tenant-scoped audit event recording & querying (Phase 2).
 */

import type { ActorType, Prisma, PrismaClient } from "@prisma/client";
import { withTenantContext } from "../../server/tenant";
import { assertPermission, type ActorScope } from "../auth/permissions";

export interface AuditEventInput {
  organizationId: string | null;
  actorType: ActorType;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
  correlationId?: string | null;
}

export async function recordAuditEventTx(
  tx: Prisma.TransactionClient,
  input: AuditEventInput,
): Promise<void> {
  await tx.systemAuditEvent.create({
    data: {
      organizationId: input.organizationId,
      actorType: input.actorType,
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata ?? {},
      correlationId: input.correlationId ?? null,
    },
  });
}

export async function listAuditEventsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  options: { limit?: number; actionPrefix?: string } = {},
) {
  assertPermission(actor.role, "audit:read");
  const take = Math.min(Math.max(options.limit ?? 100, 1), 250);

  return withTenantContext(prisma, actor.organizationId, (tx) =>
    tx.systemAuditEvent.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(options.actionPrefix
          ? { action: { startsWith: options.actionPrefix } }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
    }),
  );
}
