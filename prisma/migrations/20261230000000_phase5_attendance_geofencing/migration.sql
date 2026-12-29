-- Phase 5 Migration: Employee attendance sessions, append-only punch events
-- with server-side geofencing decisions, and manager review requests.

CREATE TYPE "PunchDirection" AS ENUM (
  'CLOCK_IN',
  'CLOCK_OUT'
);

CREATE TYPE "PunchStatus" AS ENUM (
  'RECORDED',
  'REJECTED',
  'NEEDS_REVIEW'
);

CREATE TYPE "GeofenceDecision" AS ENUM (
  'ACCEPTED_INSIDE',
  'ACCEPTED_ALTERNATE',
  'OUTSIDE_GEOFENCE',
  'NEEDS_REVIEW',
  'REMOTE_APPROVED',
  'NOT_APPLICABLE'
);

CREATE TYPE "LocationStatus" AS ENUM (
  'CAPTURED',
  'PERMISSION_DENIED',
  'UNAVAILABLE',
  'NOT_REQUESTED'
);

CREATE TYPE "AttendanceSessionStatus" AS ENUM (
  'OPEN',
  'CLOSED',
  'NEEDS_REVIEW'
);

CREATE TYPE "AttendanceRequestType" AS ENUM (
  'MISSED_CLOCK_IN',
  'MISSED_CLOCK_OUT',
  'LOCATION_REVIEW',
  'UNSCHEDULED_PUNCH'
);

CREATE TYPE "AttendanceRequestStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED'
);

-- 1. Attendance sessions (derived from punches, safe against concurrent double-taps)
CREATE TABLE "attendance_sessions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "work_date" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "shift_assignment_revision_id" UUID,
  "policy_version_id" UUID,
  "policy_snapshot" JSONB NOT NULL DEFAULT '{}',
  "status" "AttendanceSessionStatus" NOT NULL DEFAULT 'OPEN',
  "clock_in_event_id" UUID,
  "clock_in_at" TIMESTAMPTZ(3),
  "clock_out_event_id" UUID,
  "clock_out_at" TIMESTAMPTZ(3),
  "is_unscheduled" BOOLEAN NOT NULL DEFAULT false,
  "has_pending_review" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_sessions_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_sessions_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_sessions_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_sessions_org_shift_rev_fkey"
    FOREIGN KEY ("organization_id", "shift_assignment_revision_id") REFERENCES "shift_assignment_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "attendance_sessions_org_id_id_key" ON "attendance_sessions"("organization_id", "id");
CREATE UNIQUE INDEX "attendance_sessions_one_open_per_emp_idx"
  ON "attendance_sessions"("organization_id", "employee_id") WHERE "status" = 'OPEN';
CREATE INDEX "attendance_sessions_org_emp_date_idx" ON "attendance_sessions"("organization_id", "employee_id", "work_date" DESC);
CREATE INDEX "attendance_sessions_org_emp_status_idx" ON "attendance_sessions"("organization_id", "employee_id", "status");

ALTER TABLE "attendance_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_sessions_tenant_isolation" ON "attendance_sessions"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 2. Strictly append-only punch events
CREATE TABLE "attendance_punch_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "session_id" UUID,
  "employee_id" UUID NOT NULL,
  "client_event_id" TEXT NOT NULL,
  "direction" "PunchDirection" NOT NULL,
  "method" "AttendanceMethod" NOT NULL DEFAULT 'GEOFENCE',
  "punched_at" TIMESTAMPTZ(3) NOT NULL,
  "work_date" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "scheduled_workplace_id" UUID,
  "matched_workplace_id" UUID,
  "shift_assignment_revision_id" UUID,
  "policy_version_id" UUID,
  "resolved_policy_snapshot" JSONB NOT NULL DEFAULT '{}',
  "location_status" "LocationStatus" NOT NULL,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "accuracy_meters" DOUBLE PRECISION,
  "distance_meters" DOUBLE PRECISION,
  "geofence_radius_meters" INTEGER,
  "max_accuracy_meters" INTEGER,
  "geofence_decision" "GeofenceDecision" NOT NULL,
  "punch_status" "PunchStatus" NOT NULL,
  "decision_reason" TEXT NOT NULL,
  "is_simulated_location" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_punch_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_punch_events_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_org_session_fkey"
    FOREIGN KEY ("organization_id", "session_id") REFERENCES "attendance_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_org_sched_wp_fkey"
    FOREIGN KEY ("organization_id", "scheduled_workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_org_match_wp_fkey"
    FOREIGN KEY ("organization_id", "matched_workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_org_shift_rev_fkey"
    FOREIGN KEY ("organization_id", "shift_assignment_revision_id") REFERENCES "shift_assignment_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "attendance_punch_events_org_id_id_key" ON "attendance_punch_events"("organization_id", "id");
CREATE UNIQUE INDEX "attendance_punch_events_org_emp_client_key" ON "attendance_punch_events"("organization_id", "employee_id", "client_event_id");
CREATE INDEX "attendance_punch_events_org_emp_ts_idx" ON "attendance_punch_events"("organization_id", "employee_id", "punched_at" DESC);

ALTER TABLE "attendance_punch_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_punch_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_punch_events_tenant_isolation" ON "attendance_punch_events"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 3. Manager review requests for missed punches & uncertain locations
CREATE TABLE "attendance_review_requests" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "session_id" UUID,
  "punch_event_id" UUID,
  "work_date" DATE NOT NULL,
  "request_type" "AttendanceRequestType" NOT NULL,
  "requested_time_utc" TIMESTAMPTZ(3),
  "employee_note" TEXT NOT NULL,
  "status" "AttendanceRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "decision_note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "attendance_review_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_review_requests_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_review_requests_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_review_requests_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_review_requests_org_session_fkey"
    FOREIGN KEY ("organization_id", "session_id") REFERENCES "attendance_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_review_requests_org_punch_fkey"
    FOREIGN KEY ("organization_id", "punch_event_id") REFERENCES "attendance_punch_events"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "attendance_review_requests_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "attendance_review_reqs_org_status_wp_idx" ON "attendance_review_requests"("organization_id", "status", "workplace_id");
CREATE INDEX "attendance_review_reqs_org_emp_idx" ON "attendance_review_requests"("organization_id", "employee_id", "created_at" DESC);

ALTER TABLE "attendance_review_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_review_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "attendance_review_requests_tenant_isolation" ON "attendance_review_requests"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
