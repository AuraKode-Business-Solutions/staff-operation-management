import { describe, expect, it } from "vitest";
import {
  evaluateGeofenceDecision,
  haversineDistanceMeters,
  type GeofenceCandidate,
} from "@/modules/attendance/geofence";

const PRIMARY: GeofenceCandidate = {
  id: "wp-main",
  code: "ROAST",
  name: "Central Roastery",
  isPrimaryScheduled: true,
  latitude: 12.9716,
  longitude: 77.5946,
  geofenceRadiusMeters: 50,
};

const ALT: GeofenceCandidate = {
  id: "wp-alt",
  code: "AIRPORT",
  name: "Airport Kiosk",
  isPrimaryScheduled: false,
  latitude: 13.1986,
  longitude: 77.7066,
  geofenceRadiusMeters: 75,
};

describe("Phase 5 geofence decision engine", () => {
  it("computes accurate haversine distances", () => {
    expect(
      haversineDistanceMeters(12.9716, 77.5946, 12.9716, 77.5946),
    ).toBeCloseTo(0, 2);
    const d = haversineDistanceMeters(12.9716, 77.5946, 12.9726, 77.5946);
    expect(d).toBeGreaterThan(105);
    expect(d).toBeLessThan(120);
  });

  it("accepts when accuracy circle fits fully inside primary 50 m geofence", () => {
    const res = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.97165,
      longitude: 77.59462,
      accuracyMeters: 15,
      maxAcceptableAccuracyMeters: 50,
      candidates: [PRIMARY, ALT],
    });
    expect(res.decision).toBe("ACCEPTED_INSIDE");
    expect(res.punchStatus).toBe("RECORDED");
    expect(res.matchedWorkplaceId).toBe("wp-main");
  });

  it("accepts at an approved alternate workplace", () => {
    const res = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 13.19862,
      longitude: 77.70661,
      accuracyMeters: 12,
      maxAcceptableAccuracyMeters: 50,
      candidates: [PRIMARY, ALT],
    });
    expect(res.decision).toBe("ACCEPTED_ALTERNATE");
    expect(res.punchStatus).toBe("RECORDED");
    expect(res.matchedWorkplaceId).toBe("wp-alt");
  });

  it("rejects clearly outside readings", () => {
    const res = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.98,
      longitude: 77.6,
      accuracyMeters: 10,
      maxAcceptableAccuracyMeters: 50,
      candidates: [PRIMARY],
    });
    expect(res.decision).toBe("OUTSIDE_GEOFENCE");
    expect(res.punchStatus).toBe("REJECTED");
    expect(res.distanceMeters).toBeGreaterThan(500);
  });

  it("sends uncertain boundary overlap to NEEDS_REVIEW", () => {
    // ~44 m away with ±20 m accuracy: 44+20=64 > 50, 44-20=24 <= 50
    const res = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.972,
      longitude: 77.5946,
      accuracyMeters: 20,
      maxAcceptableAccuracyMeters: 50,
      candidates: [PRIMARY],
    });
    expect(res.decision).toBe("NEEDS_REVIEW");
    expect(res.punchStatus).toBe("NEEDS_REVIEW");
  });

  it("sends poor accuracy to NEEDS_REVIEW even near center", () => {
    const res = evaluateGeofenceDecision({
      locationStatus: "CAPTURED",
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 120,
      maxAcceptableAccuracyMeters: 50,
      candidates: [PRIMARY],
    });
    expect(res.decision).toBe("NEEDS_REVIEW");
    expect(res.punchStatus).toBe("NEEDS_REVIEW");
  });

  it("sends permission denied and unavailable location to NEEDS_REVIEW", () => {
    const denied = evaluateGeofenceDecision({
      locationStatus: "PERMISSION_DENIED",
      candidates: [PRIMARY],
    });
    expect(denied.decision).toBe("NEEDS_REVIEW");
    expect(denied.punchStatus).toBe("NEEDS_REVIEW");
    expect(denied.reason).toMatch(/permission/i);

    const unavailable = evaluateGeofenceDecision({
      locationStatus: "UNAVAILABLE",
      candidates: [PRIMARY],
    });
    expect(unavailable.decision).toBe("NEEDS_REVIEW");
    expect(unavailable.punchStatus).toBe("NEEDS_REVIEW");
  });
});
