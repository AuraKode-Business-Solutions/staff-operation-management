/**
 * Typed, effective-dated policy schemas and precedence definitions (Phase 3).
 *
 * Matches Staff-Operations-Development-Plan.md precedence:
 *   SHIFT_ASSIGNMENT -> EMPLOYEE -> DEPARTMENT -> WORKPLACE -> ORGANIZATION
 */

import type { AttendanceMethod, PolicyDomain, PolicyScopeType } from "@prisma/client";
import { z } from "zod";
import { BREAK_HANDLING_MODES } from "../shared/vocabulary";

export const POLICY_SCOPE_PRECEDENCE = [
  "SHIFT_ASSIGNMENT",
  "EMPLOYEE",
  "DEPARTMENT",
  "WORKPLACE",
  "ORGANIZATION",
] as const satisfies readonly PolicyScopeType[];

export const ATTENDANCE_METHODS = [
  "GEOFENCE",
  "KIOSK",
  "REMOTE",
  "FIELD_VISIT",
] as const satisfies readonly AttendanceMethod[];

export const POLICY_DOMAINS = [
  "ATTENDANCE",
  "LEAVE",
  "PAYROLL",
] as const satisfies readonly PolicyDomain[];

export const attendancePolicyRulesSchema = z.object({
  gracePeriodMinutes: z.number().int().min(0).max(180).optional(),
  earlyGraceMinutes: z.number().int().min(0).max(180).optional(),
  breakHandlingMode: z.enum(BREAK_HANDLING_MODES).optional(),
  fixedBreakMinutes: z.number().int().min(0).max(240).optional(),
  minimumFullDayMinutes: z.number().int().min(60).max(960).optional(),
  overtimeThresholdMinutes: z.number().int().min(60).max(960).optional(),
  geofenceRadiusMeters: z.number().int().min(10).max(5000).optional(),
  maxAcceptableAccuracyMeters: z.number().int().min(5).max(500).optional(),
  permittedAttendanceMethods: z.array(z.enum(ATTENDANCE_METHODS)).min(1).optional(),
  allowRemoteAttendance: z.boolean().optional(),
});

export type AttendancePolicyRules = z.infer<typeof attendancePolicyRulesSchema>;
export type ResolvedAttendancePolicyRules = Required<AttendancePolicyRules>;

export const DEFAULT_ATTENDANCE_POLICY_RULES: ResolvedAttendancePolicyRules = {
  gracePeriodMinutes: 10,
  earlyGraceMinutes: 10,
  breakHandlingMode: "FIXED_DEDUCTION",
  fixedBreakMinutes: 60,
  minimumFullDayMinutes: 480,
  overtimeThresholdMinutes: 480,
  geofenceRadiusMeters: 50,
  maxAcceptableAccuracyMeters: 50,
  permittedAttendanceMethods: ["GEOFENCE"],
  allowRemoteAttendance: false,
};

export const leavePolicyRulesSchema = z.object({
  allowHalfDay: z.boolean().optional(),
  allowUnpaidLeave: z.boolean().optional(),
  maxCarryoverDays: z.number().int().min(0).max(60).optional(),
});

export const payrollPolicyRulesSchema = z.object({
  salaryBasis: z
    .enum(["CALENDAR_DAYS", "FIXED_30_DAYS", "SCHEDULED_WORKING_DAYS"])
    .optional(),
  roundingRule: z.enum(["HALF_UP", "HALF_EVEN", "DOWN", "UP"]).optional(),
  overtimeMultiplierBps: z.number().int().min(10000).max(30000).optional(),
});

export type LeavePolicyRules = z.infer<typeof leavePolicyRulesSchema>;
export type PayrollPolicyRules = z.infer<typeof payrollPolicyRulesSchema>;

export const DEFAULT_LEAVE_POLICY_RULES: Required<LeavePolicyRules> = {
  allowHalfDay: true,
  allowUnpaidLeave: true,
  maxCarryoverDays: 10,
};

export const DEFAULT_PAYROLL_POLICY_RULES: Required<PayrollPolicyRules> = {
  salaryBasis: "CALENDAR_DAYS",
  roundingRule: "HALF_UP",
  overtimeMultiplierBps: 15000,
};

export function validateRulesForDomain(
  domain: PolicyDomain,
  rules: unknown,
): Record<string, unknown> {
  switch (domain) {
    case "ATTENDANCE":
      return attendancePolicyRulesSchema.parse(rules);
    case "LEAVE":
      return leavePolicyRulesSchema.parse(rules);
    case "PAYROLL":
      return payrollPolicyRulesSchema.parse(rules);
  }
}

export function getDefaultsForDomain(
  domain: PolicyDomain,
): Record<string, unknown> {
  switch (domain) {
    case "ATTENDANCE":
      return { ...DEFAULT_ATTENDANCE_POLICY_RULES };
    case "LEAVE":
      return { ...DEFAULT_LEAVE_POLICY_RULES };
    case "PAYROLL":
      return { ...DEFAULT_PAYROLL_POLICY_RULES };
  }
}
