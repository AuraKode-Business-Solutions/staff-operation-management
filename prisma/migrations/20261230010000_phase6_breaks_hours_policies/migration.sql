-- Phase 6 Migration: Actual break punch events, append-only approved
-- attendance adjustments, and derived daily attendance records with
-- payable time inputs.

ALTER TYPE "AttendanceRequestType" ADD VALUE IF NOT EXISTS 'BREAK_CORRECTION';
ALTER TYPE "AttendanceRequestType" ADD VALUE IF NOT EXISTS 'OVERTIME_APPROVAL';

CREATE TYPE "BreakEventType" AS ENUM (
  'BREAK_START',
  'BREAK_END'
);

CREATE TYPE "AdjustmentType" AS ENUM (
  'CLOCK_IN_TIME',
  'CLOCK_OUT_TIME',
  'BREAK_MINUTES_OVERRIDE',
  'CLOSE_UNFINISHED_BREAK',
  'OVERTIME_APPROVAL'
);

CREATE TYPE "DailyRecordStatus" AS ENUM (
  'OPEN',
  'FINAL',
  'INCOMPLETE',
  'NEEDS_REVIEW'
);

-- Extend review requests with optional structured minutes (break correction / overtime)
ALTER TABLE "attendance_review_requests"
  ADD COLUMN IF NOT EXISTS "requested_minutes" INTEGER;

-- 1. Append-only break events
CREATE TABLE "attendance_break_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "client_event_id" TEXT NOT NULL,
  "event_type" "BreakEventType" NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL,
  "work_date" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "note" TEXT,
  "is_correction" BOOLEAN NOT NULL DEFAULT false,
  "source_review_request_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_break_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_break_events_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_break_events_org_session_fkey"
    FOREIGN KEY ("organization_id", "session_id") REFERENCES "attendance_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_break_events_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "attendance_break_events_org_id_id_key" ON "attendance_break_events"("organization_id", "id");
CREATE UNIQUE INDEX "attendance_break_events_org_emp_client_key" ON "attendance_break_events"("organization_id", "employee_id", "client_event_id");
CREATE INDEX "attendance_break_events_org_session_ts_idx" ON "attendance_break_events"("organization_id", "session_id", "occurred_at");

ALTER TABLE "attendance_break_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_break_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_break_events_tenant_isolation" ON "attendance_break_events"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 2. Append-only approved adjustments
CREATE TABLE "attendance_adjustments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "work_date" DATE NOT NULL,
  "review_request_id" UUID,
  "adjustment_type" "AdjustmentType" NOT NULL,
  "effective_time_utc" TIMESTAMPTZ(3),
  "override_minutes" INTEGER,
  "reason" TEXT NOT NULL,
  "approved_by_user_id" UUID NOT NULL,
  "approved_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_adjustments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_adjustments_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustments_org_session_fkey"
    FOREIGN KEY ("organization_id", "session_id") REFERENCES "attendance_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustments_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustments_review_fkey"
    FOREIGN KEY ("review_request_id") REFERENCES "attendance_review_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustments_approver_fkey"
    FOREIGN KEY ("approved_by_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustments_minutes_nonneg_chk"
    CHECK ("override_minutes" IS NULL OR "override_minutes" >= 0)
);

CREATE INDEX "attendance_adjustments_org_session_idx" ON "attendance_adjustments"("organization_id", "session_id", "approved_at");

ALTER TABLE "attendance_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_adjustments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_adjustments_tenant_isolation" ON "attendance_adjustments"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 3. Derived daily attendance records
CREATE TABLE "attendance_daily_records" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "work_date" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "shift_assignment_revision_id" UUID,
  "policy_version_id" UUID,
  "break_handling_mode" TEXT NOT NULL,
  "effective_clock_in_at" TIMESTAMPTZ(3),
  "effective_clock_out_at" TIMESTAMPTZ(3),
  "presence_minutes" INTEGER NOT NULL DEFAULT 0,
  "actual_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "fixed_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "deducted_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "net_working_minutes" INTEGER NOT NULL DEFAULT 0,
  "grace_period_minutes" INTEGER NOT NULL DEFAULT 10,
  "early_grace_minutes" INTEGER NOT NULL DEFAULT 10,
  "is_late" BOOLEAN NOT NULL DEFAULT false,
  "late_minutes" INTEGER NOT NULL DEFAULT 0,
  "is_early_departure" BOOLEAN NOT NULL DEFAULT false,
  "early_departure_minutes" INTEGER NOT NULL DEFAULT 0,
  "minimum_full_day_minutes" INTEGER NOT NULL DEFAULT 480,
  "is_minimum_hours_short" BOOLEAN NOT NULL DEFAULT false,
  "overtime_threshold_minutes" INTEGER NOT NULL DEFAULT 480,
  "potential_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "approved_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "has_unclosed_break" BOOLEAN NOT NULL DEFAULT false,
  "is_incomplete" BOOLEAN NOT NULL DEFAULT false,
  "status" "DailyRecordStatus" NOT NULL DEFAULT 'OPEN',
  "exception_reasons" JSONB NOT NULL DEFAULT '[]',
  "trace" JSONB NOT NULL DEFAULT '{}',
  "payable_regular_minutes" INTEGER NOT NULL DEFAULT 0,
  "payable_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "recalculated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "attendance_daily_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_daily_records_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_daily_records_org_session_fkey"
    FOREIGN KEY ("organization_id", "session_id") REFERENCES "attendance_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_daily_records_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_daily_records_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_daily_records_org_shift_rev_fkey"
    FOREIGN KEY ("organization_id", "shift_assignment_revision_id") REFERENCES "shift_assignment_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "attendance_daily_records_org_session_key" ON "attendance_daily_records"("organization_id", "session_id");
CREATE INDEX "attendance_daily_records_org_emp_date_idx" ON "attendance_daily_records"("organization_id", "employee_id", "work_date" DESC);
CREATE INDEX "attendance_daily_records_org_wp_status_idx" ON "attendance_daily_records"("organization_id", "workplace_id", "status", "work_date" DESC);

ALTER TABLE "attendance_daily_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_daily_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_daily_records_tenant_isolation" ON "attendance_daily_records"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
