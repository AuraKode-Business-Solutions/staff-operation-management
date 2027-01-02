import { afterEach, describe, expect, it } from "vitest";
import {
  handleCorsPreflight,
  parseAllowedDevHosts,
  parseAllowedOrigins,
  withCorsHeaders,
} from "../../src/server/cors";
import {
  shouldDeliverInboxEvent,
  type InboxChangeEvent,
} from "../../src/server/realtime";

const baseEvent: InboxChangeEvent = {
  organizationId: "org-1",
  workplaceId: "wp-roastery",
  entityType: "leave_request",
  entityId: "req-1",
  action: "created",
  at: "2026-12-31T00:00:00.000Z",
};

describe("realtime inbox scoping", () => {
  it("delivers branch events to owner/admin and matching branch manager only", () => {
    expect(
      shouldDeliverInboxEvent(baseEvent, {
        userId: "owner-1",
        organizationId: "org-1",
        role: "OWNER",
        workplaceId: null,
      }),
    ).toBe(true);

    expect(
      shouldDeliverInboxEvent(baseEvent, {
        userId: "mgr-roastery",
        organizationId: "org-1",
        role: "MANAGER",
        workplaceId: "wp-roastery",
      }),
    ).toBe(true);

    // Airport Kiosk manager must NOT receive Central Roastery events
    expect(
      shouldDeliverInboxEvent(baseEvent, {
        userId: "mgr-airport",
        organizationId: "org-1",
        role: "MANAGER",
        workplaceId: "wp-airport",
      }),
    ).toBe(false);

    // Different organization must NEVER receive events
    expect(
      shouldDeliverInboxEvent(baseEvent, {
        userId: "owner-other",
        organizationId: "org-2",
        role: "OWNER",
        workplaceId: null,
      }),
    ).toBe(false);
  });

  it("delivers targeted read events only to the specific user", () => {
    const readEvent: InboxChangeEvent = {
      ...baseEvent,
      action: "read",
      recipientUserIds: ["priya-id"],
    };
    expect(
      shouldDeliverInboxEvent(readEvent, {
        userId: "priya-id",
        organizationId: "org-1",
        role: "MANAGER",
        workplaceId: "wp-roastery",
      }),
    ).toBe(true);
    expect(
      shouldDeliverInboxEvent(readEvent, {
        userId: "asha-id",
        organizationId: "org-1",
        role: "OWNER",
        workplaceId: null,
      }),
    ).toBe(false);
  });

  it("never delivers team inbox events to employees", () => {
    expect(
      shouldDeliverInboxEvent(baseEvent, {
        userId: "emp-1",
        organizationId: "org-1",
        role: "EMPLOYEE",
        workplaceId: "wp-roastery",
      }),
    ).toBe(false);
  });
});

describe("approved remote access origin allowlists", () => {
  const originalCors = process.env.ALLOWED_CORS_ORIGINS;

  afterEach(() => {
    if (originalCors === undefined) {
      delete process.env.ALLOWED_CORS_ORIGINS;
    } else {
      process.env.ALLOWED_CORS_ORIGINS = originalCors;
    }
  });

  it("parses hostnames and exact origins safely", () => {
    expect(
      parseAllowedDevHosts(
        "demo.ngrok-free.app, https://lan.example.com:3000/ , ",
      ),
    ).toEqual(["demo.ngrok-free.app", "lan.example.com"]);

    expect(
      parseAllowedOrigins(
        "https://portal.example.com/, http://192.168.1.5:3000, not-a-url, ftp://bad.example.com",
      ),
    ).toEqual(["https://portal.example.com", "http://192.168.1.5:3000"]);
  });

  it("accepts approved CORS origin and rejects unapproved origin on preflight", () => {
    process.env.ALLOWED_CORS_ORIGINS = "https://approved.example.com";

    const okReq = new Request("http://localhost:3000/api/v1/inbox", {
      method: "OPTIONS",
      headers: { origin: "https://approved.example.com" },
    });
    const okRes = handleCorsPreflight(okReq);
    expect(okRes.status).toBe(204);
    expect(okRes.headers.get("access-control-allow-origin")).toBe(
      "https://approved.example.com",
    );
    expect(okRes.headers.get("access-control-allow-credentials")).toBe("true");
    expect(okRes.headers.get("vary")).toContain("Origin");

    const badReq = new Request("http://localhost:3000/api/v1/inbox", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example.com" },
    });
    const badRes = handleCorsPreflight(badReq);
    expect(badRes.status).toBe(403);
    expect(badRes.headers.get("access-control-allow-origin")).toBeNull();

    const wrappedBad = withCorsHeaders(
      badReq,
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    expect(wrappedBad.headers.get("access-control-allow-origin")).toBeNull();
    expect(wrappedBad.headers.get("vary")).toContain("Origin");
  });
});
