/**
 * Transaction-local PostgreSQL Row-Level Security (RLS) context helpers.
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

export function assertValidUserId(userId: string): string {
  const trimmed = userId.trim();
  if (!UUID_RE.test(trimmed)) {
    throw new AppError(
      "UNAUTHORIZED",
      "A valid user UUID is required for user-scoped database access.",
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

/**
 * Sets `app.current_user_id` transaction-locally so a user can read ONLY their own
 * active memberships, organizations, and assigned workplace label under FORCE RLS.
 */
export async function withUserContext<T>(
  prisma: PrismaClient,
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const validUserId = assertValidUserId(userId);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${validUserId}, true)`;
    return fn(tx);
  });
}

/**
 * Sets `app.invite_token_hash` transaction-locally to inspect a single invite matching
 * the exact SHA-256 hash of an opaque invite token without exposing other tenants' rows.
 */
export async function withInviteTokenContext<T>(
  prisma: PrismaClient,
  tokenHash: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!/^[0-9a-f]{64}$/i.test(tokenHash)) {
    throw new AppError("NOT_FOUND", "Invitation not found or invalid.");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${tokenHash.toLowerCase()}, true)`;
    return fn(tx);
  });
}
