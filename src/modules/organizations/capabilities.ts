/**
 * Server-side capability enforcement helper (Phase 3).
 *
 * Disabling a module blocks NEW operations with `403 CAPABILITY_DISABLED`
 * while preserving authorized read access to existing historical records.
 */

import type { CapabilityKey, Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";

export type CapabilityMap = Record<CapabilityKey, boolean>;

export async function getCapabilityMapTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<CapabilityMap> {
  const rows = await tx.organizationCapability.findMany({
    where: { organizationId },
    select: { capabilityKey: true, enabled: true },
  });

  const map: CapabilityMap = {
    employee_portal: false,
    shifts: false,
    geofence: false,
    breaks: false,
    kiosk: false,
    field_sales: false,
    leave: false,
    expenses: false,
    payroll: false,
  };

  for (const row of rows) {
    map[row.capabilityKey] = row.enabled;
  }
  return map;
}

export async function getCapabilityMap(
  prisma: PrismaClient,
  organizationId: string,
): Promise<CapabilityMap> {
  return withTenantContext(prisma, organizationId, (tx) =>
    getCapabilityMapTx(tx, organizationId),
  );
}

export function assertCapabilityEnabled(
  capabilities: CapabilityMap,
  key: CapabilityKey,
  operationDescription?: string,
): void {
  if (!capabilities[key]) {
    throw new AppError(
      "CAPABILITY_DISABLED",
      operationDescription
        ? `The "${key}" module is disabled for this organization; cannot ${operationDescription}.`
        : `The "${key}" module is disabled for this organization.`,
      { capability: key },
    );
  }
}

export async function requireCapability(
  prisma: PrismaClient,
  organizationId: string,
  key: CapabilityKey,
  operationDescription?: string,
): Promise<void> {
  const map = await getCapabilityMap(prisma, organizationId);
  assertCapabilityEnabled(map, key, operationDescription);
}
