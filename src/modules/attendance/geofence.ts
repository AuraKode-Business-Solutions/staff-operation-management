/**
 * Pure server-side geofence distance and accuracy-circle decision engine (Phase 5).
 *
 * Matches Staff-Operations-Development-Plan.md:
 *   - Default radius: 50 m (DEFAULT_GEOFENCE_RADIUS_METERS)
 *   - Accept when the reported accuracy circle fits inside the geofence
 *   - Reject clearly outside readings (distance - accuracy > radius)
 *   - Send overlapping boundary, poor accuracy, denied, or unavailable readings
 *     to manager review (NEEDS_REVIEW)
 *   - Treat geolocation as a signal, never identity verification.
 */

import type { GeofenceDecision, LocationStatus, PunchStatus } from "@prisma/client";
import { DEFAULT_GEOFENCE_RADIUS_METERS } from "../shared/vocabulary";

const EARTH_RADIUS_METERS = 6_371_000;

export interface GeofenceCandidate {
  id: string;
  name: string;
  code: string;
  isPrimaryScheduled: boolean;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusMeters: number;
}

export interface GeofenceEvalInput {
  locationStatus: LocationStatus;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  maxAcceptableAccuracyMeters?: number | null;
  candidates: GeofenceCandidate[];
}

export interface GeofenceEvalResult {
  decision: GeofenceDecision;
  punchStatus: PunchStatus;
  matchedWorkplaceId: string | null;
  matchedWorkplaceName: string | null;
  distanceMeters: number | null;
  radiusMeters: number | null;
  maxAccuracyMeters: number;
  reason: string;
  nextAction: string;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle distance in meters between two WGS-84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

export function evaluateGeofenceDecision(
  input: GeofenceEvalInput,
): GeofenceEvalResult {
  const maxAcc = input.maxAcceptableAccuracyMeters ?? 50;
  const primary =
    input.candidates.find((c) => c.isPrimaryScheduled) ?? input.candidates[0];
  const fallbackRadius =
    primary?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_RADIUS_METERS;

  if (input.locationStatus === "PERMISSION_DENIED") {
    return {
      decision: "NEEDS_REVIEW",
      punchStatus: "NEEDS_REVIEW",
      matchedWorkplaceId: primary?.id ?? null,
      matchedWorkplaceName: primary?.name ?? null,
      distanceMeters: null,
      radiusMeters: fallbackRadius,
      maxAccuracyMeters: maxAcc,
      reason:
        "Location permission was blocked, so we saved your punch for manager review.",
      nextAction:
        "Allow location access in your browser settings for future punches, or wait for your manager to approve this one.",
    };
  }

  if (
    input.locationStatus === "UNAVAILABLE" ||
    typeof input.latitude !== "number" ||
    typeof input.longitude !== "number" ||
    Number.isNaN(input.latitude) ||
    Number.isNaN(input.longitude)
  ) {
    return {
      decision: "NEEDS_REVIEW",
      punchStatus: "NEEDS_REVIEW",
      matchedWorkplaceId: primary?.id ?? null,
      matchedWorkplaceName: primary?.name ?? null,
      distanceMeters: null,
      radiusMeters: fallbackRadius,
      maxAccuracyMeters: maxAcc,
      reason:
        "Couldn't read a GPS location right now, so we saved your punch for manager review.",
      nextAction:
        "Move closer to a window or open sky next time, or ask your manager to confirm this punch.",
    };
  }

  const configured = input.candidates.filter(
    (c) => typeof c.latitude === "number" && typeof c.longitude === "number",
  );
  if (configured.length === 0) {
    return {
      decision: "NEEDS_REVIEW",
      punchStatus: "NEEDS_REVIEW",
      matchedWorkplaceId: primary?.id ?? null,
      matchedWorkplaceName: primary?.name ?? null,
      distanceMeters: null,
      radiusMeters: fallbackRadius,
      maxAccuracyMeters: maxAcc,
      reason:
        "This work location doesn't have map coordinates configured yet. Saved for manager review.",
      nextAction:
        "Ask your manager to add coordinates under Locations so future punches verify automatically.",
    };
  }

  const hasValidAccuracy =
    typeof input.accuracyMeters === "number" &&
    !Number.isNaN(input.accuracyMeters) &&
    input.accuracyMeters >= 0;

  if (!hasValidAccuracy) {
    return {
      decision: "NEEDS_REVIEW",
      punchStatus: "NEEDS_REVIEW",
      matchedWorkplaceId: primary?.id ?? null,
      matchedWorkplaceName: primary?.name ?? null,
      distanceMeters: null,
      radiusMeters: fallbackRadius,
      maxAccuracyMeters: maxAcc,
      reason:
        "Your device didn't report GPS accuracy, so we saved your punch for manager review.",
      nextAction: "Wait for your manager to confirm this punch.",
    };
  }

  const accuracy = input.accuracyMeters!;

  const evaluated = configured.map((c) => {
    const distance = Math.round(
      haversineDistanceMeters(
        input.latitude!,
        input.longitude!,
        c.latitude!,
        c.longitude!,
      ),
    );
    const radius = c.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS;
    const fitsInside =
      distance + accuracy <= radius && accuracy <= maxAcc;
    const clearlyOutside = distance - accuracy > radius;
    return {
      candidate: c,
      distance,
      radius,
      fitsInside,
      clearlyOutside,
      uncertain: !fitsInside && !clearlyOutside,
    };
  });

  // 1. Prefer an accepted match at the scheduled primary site, then any approved alternate site.
  const acceptedPrimary = evaluated.find(
    (e) => e.candidate.isPrimaryScheduled && e.fitsInside,
  );
  if (acceptedPrimary) {
    return {
      decision: "ACCEPTED_INSIDE",
      punchStatus: "RECORDED",
      matchedWorkplaceId: acceptedPrimary.candidate.id,
      matchedWorkplaceName: acceptedPrimary.candidate.name,
      distanceMeters: acceptedPrimary.distance,
      radiusMeters: acceptedPrimary.radius,
      maxAccuracyMeters: maxAcc,
      reason: `Recorded at ${acceptedPrimary.candidate.name} (${acceptedPrimary.distance} m from center, ±${Math.round(accuracy)} m accuracy, ${acceptedPrimary.radius} m area).`,
      nextAction: "You're all set.",
    };
  }

  const acceptedAlt = evaluated.find(
    (e) => !e.candidate.isPrimaryScheduled && e.fitsInside,
  );
  if (acceptedAlt) {
    return {
      decision: "ACCEPTED_ALTERNATE",
      punchStatus: "RECORDED",
      matchedWorkplaceId: acceptedAlt.candidate.id,
      matchedWorkplaceName: acceptedAlt.candidate.name,
      distanceMeters: acceptedAlt.distance,
      radiusMeters: acceptedAlt.radius,
      maxAccuracyMeters: maxAcc,
      reason: `Recorded at approved alternate location ${acceptedAlt.candidate.name} (${acceptedAlt.distance} m from center, ±${Math.round(accuracy)} m accuracy, ${acceptedAlt.radius} m area).`,
      nextAction: "You're all set.",
    };
  }

  // 2. Any overlapping boundary or overly wide GPS circle -> NEEDS_REVIEW.
  const nearestUncertain = evaluated
    .filter((e) => e.uncertain)
    .sort((a, b) => a.distance - b.distance)[0];
  if (nearestUncertain) {
    return {
      decision: "NEEDS_REVIEW",
      punchStatus: "NEEDS_REVIEW",
      matchedWorkplaceId: nearestUncertain.candidate.id,
      matchedWorkplaceName: nearestUncertain.candidate.name,
      distanceMeters: nearestUncertain.distance,
      radiusMeters: nearestUncertain.radius,
      maxAccuracyMeters: maxAcc,
      reason:
        accuracy > maxAcc
          ? `GPS signal is uncertain (±${Math.round(accuracy)} m accuracy at ${nearestUncertain.distance} m from ${nearestUncertain.candidate.name}). Saved for manager review.`
          : `You're right near the edge of ${nearestUncertain.candidate.name} (${nearestUncertain.distance} m away, ±${Math.round(accuracy)} m accuracy vs ${nearestUncertain.radius} m area). Saved for manager review.`,
      nextAction:
        "Your punch is already sent to your manager for review — no need to tap again.",
    };
  }

  // 3. Clearly outside all authorized locations -> REJECTED.
  const nearest = [...evaluated].sort((a, b) => a.distance - b.distance)[0]!;
  return {
    decision: "OUTSIDE_GEOFENCE",
    punchStatus: "REJECTED",
    matchedWorkplaceId: nearest.candidate.id,
    matchedWorkplaceName: nearest.candidate.name,
    distanceMeters: nearest.distance,
    radiusMeters: nearest.radius,
    maxAccuracyMeters: maxAcc,
    reason: `You're about ${nearest.distance} m away from ${nearest.candidate.name}, outside its ${nearest.radius} m check-in area.`,
    nextAction:
      "Move closer to your work location and try again, or send a location review request below if you're already on site.",
  };
}
