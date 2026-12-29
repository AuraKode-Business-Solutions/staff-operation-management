/**
 * Canonical Phase 1 calculation and domain vocabulary.
 * Matches docs/calculation-vocabulary.md verbatim.
 */

export const ROUNDING_RULES = ["HALF_UP", "HALF_EVEN", "DOWN", "UP"] as const;
export type RoundingRule = (typeof ROUNDING_RULES)[number];

export const BREAK_HANDLING_MODES = [
  "FIXED_DEDUCTION",
  "ACTUAL_PUNCHES",
  "GREATER_OF_FIXED_OR_ACTUAL",
] as const;
export type BreakHandlingMode = (typeof BREAK_HANDLING_MODES)[number];

export const GEOFENCE_DECISIONS = [
  "ACCEPTED_INSIDE",
  "ACCEPTED_ALTERNATE",
  "OUTSIDE_GEOFENCE",
  "NEEDS_REVIEW",
] as const;
export type GeofenceDecision = (typeof GEOFENCE_DECISIONS)[number];

export const SYNC_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "NEEDS_REVIEW",
  "REJECTED",
  "CONFLICT",
] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const FINANCIAL_ENTRY_CLASSES = [
  "WAGE",
  "ADJUSTMENT",
  "PAYMENT",
] as const;
export type FinancialEntryClass = (typeof FINANCIAL_ENTRY_CLASSES)[number];

export const VISIT_STATUSES = [
  "PLANNED",
  "IN_PROGRESS",
  "PENDING_REVIEW",
  "COMPLETED",
  "MISSED",
  "CANCELLED",
] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const DEFAULT_GEOFENCE_RADIUS_METERS = 50;

export const PHASE1_WORKER_JOBS = {
  heartbeat: "system.heartbeat",
} as const;
