/**
 * Transaction-local PostgreSQL Row-Level Security (RLS) tenant context helper.
 *
 * All tenant-owned queries must run inside `withTenantContext(...)`, which sets
 * `app.current_organization_id` transaction-locally (`is_local = true`).
 * Setting it locally ensures connection-pool safety and fails closed when unset.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "./errors";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidOrganizationId(organizationId: string): string {
  const trimmed = organizationId.trim();
  if (!UUID_RE.test(trimmed)) {
    throw new AppError(
      "TENANT_SCOPE_MISMATCH",
      "A valid organization UUID is required for tenant-scoped database access.",
    );
  }
  return trimmed;
}

export async function withTenantContext<T>(
  prisma: PrismaClient,
  organizationId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const validOrgId = assertValidOrganizationId(organizationId);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${validOrgId}, true)`;
    return fn(tx);
  });
}
