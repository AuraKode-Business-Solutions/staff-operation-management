/**
 * Editable starter template catalog (Phase 3).
 *
 * Templates prefill organization capabilities and default attendance policy rules.
 * Applying a template creates/updates the tenant's own settings—no separate code paths
 * or schemas exist per industry.
 */

import type {
  AttendanceMethod,
  CapabilityKey,
  IndustryTemplate,
  WorkplaceType,
} from "@prisma/client";
import type { ResolvedAttendancePolicyRules } from "../policies/types";

export interface StarterTemplateDefinition {
  key: IndustryTemplate;
  label: string;
  description: string;
  defaultWorkplaceType: WorkplaceType;
  capabilities: Record<CapabilityKey, boolean>;
  defaultAttendanceRules: ResolvedAttendancePolicyRules;
  sampleMethods: AttendanceMethod[];
}

export const STARTER_TEMPLATES: Record<
  IndustryTemplate,
  StarterTemplateDefinition
> = {
  OFFICE: {
    key: "OFFICE",
    label: "Office",
    description:
      "Weekday shifts, 50 m office geofence, fixed 60 min lunch deduction, approved remote attendance, leave and payroll.",
    defaultWorkplaceType: "OFFICE",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: false,
      field_sales: false,
      leave: true,
      expenses: false,
      payroll: true,
    },
    defaultAttendanceRules: {
      gracePeriodMinutes: 15,
      earlyGraceMinutes: 10,
      breakHandlingMode: "FIXED_DEDUCTION",
      fixedBreakMinutes: 60,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 540,
      geofenceRadiusMeters: 50,
      maxAcceptableAccuracyMeters: 50,
      permittedAttendanceMethods: ["GEOFENCE", "REMOTE"],
      allowRemoteAttendance: true,
    },
    sampleMethods: ["GEOFENCE", "REMOTE"],
  },

  RETAIL: {
    key: "RETAIL",
    label: "Retail",
    description:
      "Multi-branch rosters, counter kiosk punches, geofence backup, actual break punches, leave and payroll.",
    defaultWorkplaceType: "RETAIL_BRANCH",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: true,
      field_sales: false,
      leave: true,
      expenses: false,
      payroll: true,
    },
    defaultAttendanceRules: {
      gracePeriodMinutes: 10,
      earlyGraceMinutes: 5,
      breakHandlingMode: "ACTUAL_PUNCHES",
      fixedBreakMinutes: 45,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 480,
      geofenceRadiusMeters: 50,
      maxAcceptableAccuracyMeters: 40,
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE"],
      allowRemoteAttendance: false,
    },
    sampleMethods: ["KIOSK", "GEOFENCE"],
  },

  WAREHOUSE_DISTRIBUTION: {
    key: "WAREHOUSE_DISTRIBUTION",
    label: "Warehouse & Distribution",
    description:
      "Rotating shifts, shared kiosk or 100 m geofence, approved overtime, optional field sales and expenses for reps.",
    defaultWorkplaceType: "WAREHOUSE",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: true,
      field_sales: true,
      leave: true,
      expenses: true,
      payroll: true,
    },
    defaultAttendanceRules: {
      gracePeriodMinutes: 10,
      earlyGraceMinutes: 5,
      breakHandlingMode: "GREATER_OF_FIXED_OR_ACTUAL",
      fixedBreakMinutes: 45,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 480,
      geofenceRadiusMeters: 100,
      maxAcceptableAccuracyMeters: 50,
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE", "FIELD_VISIT"],
      allowRemoteAttendance: false,
    },
    sampleMethods: ["KIOSK", "GEOFENCE", "FIELD_VISIT"],
  },

  HOSPITALITY: {
    key: "HOSPITALITY",
    label: "Hospitality",
    description:
      "Overnight rosters, department scheduling, shared kiosk attendance, tight grace windows and daily coverage.",
    defaultWorkplaceType: "RETAIL_BRANCH",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: true,
      field_sales: false,
      leave: true,
      expenses: false,
      payroll: true,
    },
    defaultAttendanceRules: {
      gracePeriodMinutes: 5,
      earlyGraceMinutes: 5,
      breakHandlingMode: "ACTUAL_PUNCHES",
      fixedBreakMinutes: 30,
      minimumFullDayMinutes: 480,
      overtimeThresholdMinutes: 480,
      geofenceRadiusMeters: 50,
      maxAcceptableAccuracyMeters: 40,
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE"],
      allowRemoteAttendance: false,
    },
    sampleMethods: ["KIOSK", "GEOFENCE"],
  },

  FIELD_SALES_SERVICES: {
    key: "FIELD_SALES_SERVICES",
    label: "Field Sales & Services",
    description:
      "Customer or job-site check-ins, territory assignments, remote permissions, expenses, leave and payroll.",
    defaultWorkplaceType: "FIELD_TERRITORY",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: false,
      kiosk: false,
      field_sales: true,
      leave: true,
      expenses: true,
      payroll: true,
    },
    defaultAttendanceRules: {
      gracePeriodMinutes: 20,
      earlyGraceMinutes: 15,
      breakHandlingMode: "FIXED_DEDUCTION",
      fixedBreakMinutes: 45,
      minimumFullDayMinutes: 420,
      overtimeThresholdMinutes: 540,
      geofenceRadiusMeters: 150,
      maxAcceptableAccuracyMeters: 100,
      permittedAttendanceMethods: ["FIELD_VISIT", "GEOFENCE", "REMOTE"],
      allowRemoteAttendance: true,
    },
    sampleMethods: ["FIELD_VISIT", "GEOFENCE", "REMOTE"],
  },
};

export const STARTER_TEMPLATE_LIST = Object.values(STARTER_TEMPLATES);
