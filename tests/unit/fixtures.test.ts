import { describe, expect, it } from "vitest";
import {
  CANONICAL_TEST_ACCOUNTS,
  SYNTHETIC_ORG_IDS,
  SYNTHETIC_TENANTS,
  SYNTHETIC_USERS,
} from "../../fixtures/synthetic-tenants";

describe("synthetic fixtures integrity", () => {
  it("covers office, retail, and distributor with field reps", () => {
    const templates = SYNTHETIC_TENANTS.map((t) => t.industryTemplate);
    expect(templates).toEqual(
      expect.arrayContaining(["OFFICE", "RETAIL", "WAREHOUSE_DISTRIBUTION"]),
    );

    const distributor = SYNTHETIC_TENANTS.find(
      (t) => t.id === SYNTHETIC_ORG_IDS.distributor,
    );
    expect(distributor?.capabilities.field_sales).toBe(true);
    expect(
      distributor?.memberships.some((m) => m.role === "FIELD_REP"),
    ).toBe(true);
    expect(
      distributor?.workplaces.some((w) => w.type === "CUSTOMER_SITE"),
    ).toBe(true);
  });

  it("includes owner, manager, employee, and disconnected kiosk test accounts", () => {
    expect(CANONICAL_TEST_ACCOUNTS.owner.role).toBe("OWNER");
    expect(CANONICAL_TEST_ACCOUNTS.manager.role).toBe("MANAGER");
    expect(CANONICAL_TEST_ACCOUNTS.manager.scopedWorkplaceId).toBeTruthy();
    expect(CANONICAL_TEST_ACCOUNTS.employee.role).toBe("EMPLOYEE");
    expect(CANONICAL_TEST_ACCOUNTS.disconnectedKiosk.status).toBe("DISCONNECTED");

    const retail = SYNTHETIC_TENANTS.find(
      (t) => t.id === SYNTHETIC_ORG_IDS.retail,
    );
    const kiosk = retail?.devices.find(
      (d) => d.id === CANONICAL_TEST_ACCOUNTS.disconnectedKiosk.deviceId,
    );
    expect(kiosk?.status).toBe("DISCONNECTED");
    expect(kiosk?.lastHeartbeatAt).toBeNull();
  });

  it("uses only reserved non-routable synthetic email addresses", () => {
    for (const user of SYNTHETIC_USERS) {
      expect(user.email.endsWith(".invalid")).toBe(true);
    }
  });

  it("enforces positive geofence radii and valid ISO currencies", () => {
    for (const tenant of SYNTHETIC_TENANTS) {
      expect(tenant.currency).toMatch(/^[A-Z]{3}$/);
      for (const wp of tenant.workplaces) {
        expect(wp.geofenceRadiusMeters).toBeGreaterThan(0);
      }
    }
  });
});
