import { describe, expect, it } from "vitest";
import {
  assignVisitsSchema,
  createFieldSiteSchema,
  generateSiteQrToken,
  recordVisitEventSchema,
} from "../../src/modules/field/service";
import { evaluateGeofenceDecision } from "../../src/modules/attendance/geofence";
import { sha256Hex } from "../../src/modules/kiosk/crypto";

describe("Phase 11 — field visits unit checks", () => {
  it("generates uppercase QR tokens with matching SHA-256 hash and 4-char hint", () => {
    const qr = generateSiteQrToken();
    expect(qr.token).toMatch(/^QR-SITE-[0-9A-F]{8}$/);
    expect(qr.hint).toBe(qr.token.slice(-4));
    expect(qr.hash).toBe(sha256Hex(qr.token));
  });

  it("validates customer site defaults (separate from shift attendance)", () => {
    const parsed = createFieldSiteSchema.parse({
      code: "site-alpha",
      name: "Alpha Roasters",
      customerName: "Alpha Hospitality",
      latitude: 12.9784,
      longitude: 77.6408,
    });
    expect(parsed.countsForAttendance).toBe(false);
    expect(parsed.geofenceRadiusMeters).toBe(75);
    expect(parsed.verificationMethod).toBe("GPS_OR_QR");
    expect(parsed.requirePhoto).toBe(false);
    expect(parsed.requireSignOff).toBe(false);
  });

  it("rejects excessive recurrence counts and malformed dates", () => {
    expect(() =>
      assignVisitsSchema.parse({
        siteId: "11111111-1111-4111-8111-111111111111",
        assignedEmployeeId: "22222222-2222-4222-8222-222222222222",
        scheduledDate: "2027/01/02",
        idempotencyKey: "key-1",
      }),
    ).toThrow();

    expect(() =>
      assignVisitsSchema.parse({
        siteId: "11111111-1111-4111-8111-111111111111",
        assignedEmployeeId: "22222222-2222-4222-8222-222222222222",
        scheduledDate: "2027-01-02",
        recurrence: "WEEKLY",
        recurrenceCount: 25,
        idempotencyKey: "key-2",
      }),
    ).toThrow();
  });

  it("rejects non-image photo evidence data URLs", () => {
    expect(() =>
      recordVisitEventSchema.parse({
        clientEventId: "evt-bad-photo",
        eventType: "CHECK_IN",
        photoDataUrl: "data:text/html,<script>alert(1)</script>",
      }),
    ).toThrow();

    const valid = recordVisitEventSchema.parse({
      clientEventId: "evt-good-photo",
      eventType: "CHECK_IN",
      photoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(valid.photoDataUrl).toContain("data:image/png");
  });

  it("reuses server geofence accuracy rules for inside, outside, and uncertain checks", () => {
    const candidate = [
      {
        id: "site-1",
        name: "Indiranagar Cafe",
        code: "SITE-INDR",
        isPrimaryScheduled: true,
        latitude: 12.9784,
        longitude: 77.6408,
        geofenceRadiusMeters: 75,
      },
    ];

    const inside = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.9785,
      longitude: 77.6408,
      accuracyMeters: 12,
      maxAcceptableAccuracyMeters: 75,
      candidates: candidate,
    });
    expect(inside.punchStatus).toBe("RECORDED");

    const outside = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.985,
      longitude: 77.65,
      accuracyMeters: 15,
      maxAcceptableAccuracyMeters: 75,
      candidates: candidate,
    });
    expect(outside.punchStatus).toBe("REJECTED");

    const uncertain = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.97905,
      longitude: 77.6408,
      accuracyMeters: 30,
      maxAcceptableAccuracyMeters: 75,
      candidates: candidate,
    });
    expect(uncertain.punchStatus).toBe("NEEDS_REVIEW");
  });
});
