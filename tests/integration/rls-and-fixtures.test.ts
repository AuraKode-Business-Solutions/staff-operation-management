/**
 * Real PostgreSQL integration tests for Phase 1.
 *
 * Requires DATABASE_URL pointing to the RESTRICTED `app_runtime` role (NOBYPASSRLS)
 * with migrations applied and synthetic fixtures seeded.
 */

import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import {
  CANONICAL_TEST_ACCOUNTS,
  SYNTHETIC_ORG_IDS,
} from "../../fixtures/synthetic-tenants";
import { checkReadiness } from "../../src/modules/health/service";
import { withTenantContext } from "../../src/server/tenant";
import { recordHeartbeat } from "../../worker/jobs/heartbeat";

const prisma = new PrismaClient();

afterAll(async () => {
  await prisma.$disconnect();
});

describe("PostgreSQL runtime role and RLS isolation", () => {
  it("runs as a non-superuser role without BYPASSRLS", async () => {
    const rows = await prisma.$queryRaw<
      Array<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean }>
    >`
      SELECT current_user, r.rolsuper, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `;
    expect(rows[0]).toBeDefined();
    expect(rows[0]?.rolsuper).toBe(false);
    expect(rows[0]?.rolbypassrls).toBe(false);
  });

  it("fails closed when no tenant context is set", async () => {
    const orgs = await prisma.organization.findMany();
    const employees = await prisma.employee.findMany();
    expect(orgs).toEqual([]);
    expect(employees).toEqual([]);
  });

  it("isolates reads strictly to the active organization", async () => {
    const officeEmployees = await withTenantContext(
      prisma,
      SYNTHETIC_ORG_IDS.office,
      (tx) => tx.employee.findMany(),
    );
    expect(officeEmployees.length).toBe(3);
    expect(
      officeEmployees.every((e) => e.organizationId === SYNTHETIC_ORG_IDS.office),
    ).toBe(true);

    const retailDevices = await withTenantContext(
      prisma,
      SYNTHETIC_ORG_IDS.retail,
      (tx) => tx.deviceRegistration.findMany(),
    );
    const disconnected = retailDevices.find(
      (d) => d.deviceCode === CANONICAL_TEST_ACCOUNTS.disconnectedKiosk.deviceCode,
    );
    expect(disconnected).toBeDefined();
    expect(disconnected?.status).toBe("DISCONNECTED");

    const distributorWorkplaces = await withTenantContext(
      prisma,
      SYNTHETIC_ORG_IDS.distributor,
      (tx) => tx.workplace.findMany(),
    );
    expect(
      distributorWorkplaces.some((w) => w.type === "CUSTOMER_SITE"),
    ).toBe(true);
    expect(
      distributorWorkplaces.every(
        (w) => w.organizationId === SYNTHETIC_ORG_IDS.distributor,
      ),
    ).toBe(true);
  });

  it("rejects cross-tenant inserts via RLS WITH CHECK", async () => {
    await expect(
      withTenantContext(prisma, SYNTHETIC_ORG_IDS.office, (tx) =>
        tx.department.create({
          data: {
            organizationId: SYNTHETIC_ORG_IDS.retail,
            code: "ILLEGAL-CROSS",
            name: "Should Be Rejected",
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("rejects cross-tenant workplace linkage via composite FK", async () => {
    await expect(
      withTenantContext(prisma, SYNTHETIC_ORG_IDS.office, (tx) =>
        tx.employee.create({
          data: {
            organizationId: SYNTHETIC_ORG_IDS.office,
            employeeCode: "BAD-FK-01",
            fullName: "Cross Tenant Employee",
            employmentType: "FULL_TIME",
            // Retail Indiranagar workplace ID!
            primaryWorkplaceId: "22222222-2222-4222-8222-000000000101",
            joinDate: new Date("2026-01-01T00:00:00.000Z"),
          },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("worker heartbeat and readiness integration", () => {
  it("records a heartbeat row and reports ready status", async () => {
    const result = await recordHeartbeat(prisma, "integration-test-worker", {
      source: "manual",
      enqueuedAt: new Date().toISOString(),
    });
    expect(result.heartbeatId).toBeTruthy();

    const readiness = await checkReadiness(prisma, { staleThresholdSeconds: 60 });
    expect(readiness.status).toBe("ready");
    expect(readiness.checks.database.ok).toBe(true);
    expect(readiness.checks.worker.ok).toBe(true);
    expect(readiness.checks.worker.workerId).toBeTruthy();
  });
});
