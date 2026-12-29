import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/server/env";
import { AppError, toErrorEnvelope } from "../../src/server/errors";
import { assertValidOrganizationId } from "../../src/server/tenant";

describe("env validation", () => {
  it("parses valid server configuration with defaults", () => {
    const env = parseEnv({
      DATABASE_URL: "postgresql://app_runtime:pass@localhost:5432/staff_ops",
    });
    expect(env.NODE_ENV).toBe("development");
    expect(env.WORKER_HEARTBEAT_INTERVAL_SECONDS).toBe(30);
    expect(env.PGBOSS_SCHEMA).toBe("pgboss");
  });

  it("rejects missing DATABASE_URL and unsafe pgboss schema names", () => {
    expect(() => parseEnv({})).toThrow(/Invalid environment configuration/);
    expect(() =>
      parseEnv({
        DATABASE_URL: "postgresql://app_runtime:pass@localhost:5432/staff_ops",
        PGBOSS_SCHEMA: "public; DROP TABLE users;",
      }),
    ).toThrow(/PGBOSS_SCHEMA/);
  });
});

describe("error taxonomy", () => {
  it("maps AppError codes to canonical HTTP status envelopes", () => {
    const err = new AppError("TENANT_SCOPE_MISMATCH", "Cross-tenant denied", {
      field: "organizationId",
    });
    const res = toErrorEnvelope(err, "corr-123");
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: {
        code: "TENANT_SCOPE_MISMATCH",
        message: "Cross-tenant denied",
        correlationId: "corr-123",
        details: { field: "organizationId" },
      },
    });
  });

  it("redacts unknown errors into INTERNAL_ERROR", () => {
    const res = toErrorEnvelope(new Error("secret db password"), "corr-456");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(res.body.error.message).not.toContain("secret");
  });
});

describe("tenant identifier validation", () => {
  it("accepts valid UUIDs and rejects empty or malformed values", () => {
    expect(
      assertValidOrganizationId("11111111-1111-4111-8111-111111111111"),
    ).toBe("11111111-1111-4111-8111-111111111111");
    expect(() => assertValidOrganizationId("")).toThrow(AppError);
    expect(() => assertValidOrganizationId("not-a-uuid")).toThrow(AppError);
  });
});
