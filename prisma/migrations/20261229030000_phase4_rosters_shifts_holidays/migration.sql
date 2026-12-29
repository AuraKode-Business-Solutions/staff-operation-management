-- Phase 4 Migration: Rosters, shifts (fixed/flexible/rotating/split/overnight),
-- branch holidays, immutable published revisions, shift swaps, and notifications.

CREATE TYPE "ShiftType" AS ENUM (
  'FIXED',
  'FLEXIBLE',
  'ROTATING',
  'SPLIT',
  'OVERNIGHT'
);

CREATE TYPE "RosterStatus" AS ENUM (
  'DRAFT',
  'PUBLISHED'
);

CREATE TYPE "AssignmentKind" AS ENUM (
  'SHIFT',
  'WEEKLY_OFF',
  'HOLIDAY'
);

CREATE TYPE "SwapStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED'
);

CREATE TYPE "NotificationStatus" AS ENUM (
  'UNREAD',
  'READ'
);

-- 1. Reusable shift templates
CREATE TABLE "shift_templates" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shift_type" "ShiftType" NOT NULL,
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "crosses_midnight" BOOLEAN NOT NULL DEFAULT false,
  "split_segments" JSONB,
  "flexible_window_minutes" INTEGER,
  "minimum_headcount" INTEGER NOT NULL DEFAULT 1,
  "break_minutes" INTEGER NOT NULL DEFAULT 0,
  "color" TEXT NOT NULL DEFAULT 'teal',
  "policy_version_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "shift_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shift_templates_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_templates_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_templates_policy_fkey"
    FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "shift_templates_min_headcount_chk" CHECK ("minimum_headcount" >= 0),
  CONSTRAINT "shift_templates_break_chk" CHECK ("break_minutes" >= 0)
);

CREATE UNIQUE INDEX "shift_templates_org_id_id_key" ON "shift_templates"("organization_id", "id");
CREATE UNIQUE INDEX "shift_templates_org_code_key" ON "shift_templates"("organization_id", "code");
CREATE INDEX "shift_templates_org_wp_idx" ON "shift_templates"("organization_id", "workplace_id");

ALTER TABLE "shift_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY "shift_templates_tenant_isolation" ON "shift_templates"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 2. Branch and organization holidays
CREATE TABLE "branch_holidays" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID,
  "holiday_date" DATE NOT NULL,
  "name" TEXT NOT NULL,
  "is_recurring" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "branch_holidays_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branch_holidays_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "branch_holidays_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "branch_holidays_org_wide_date_key"
  ON "branch_holidays"("organization_id", "holiday_date") WHERE "workplace_id" IS NULL;
CREATE UNIQUE INDEX "branch_holidays_org_wp_date_key"
  ON "branch_holidays"("organization_id", "workplace_id", "holiday_date") WHERE "workplace_id" IS NOT NULL;
CREATE INDEX "branch_holidays_org_date_idx" ON "branch_holidays"("organization_id", "holiday_date");
CREATE INDEX "branch_holidays_org_wp_date_idx" ON "branch_holidays"("organization_id", "workplace_id", "holiday_date");

ALTER TABLE "branch_holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_holidays" FORCE ROW LEVEL SECURITY;
CREATE POLICY "branch_holidays_tenant_isolation" ON "branch_holidays"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 3. Rosters
CREATE TABLE "rosters" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "status" "RosterStatus" NOT NULL DEFAULT 'DRAFT',
  "current_revision" INTEGER NOT NULL DEFAULT 0,
  "has_unpublished_changes" BOOLEAN NOT NULL DEFAULT false,
  "published_at" TIMESTAMPTZ(3),
  "published_by_user_id" UUID,
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "rosters_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rosters_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "rosters_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "rosters_creator_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "rosters_publisher_fkey"
    FOREIGN KEY ("published_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "rosters_date_order_chk" CHECK ("end_date" >= "start_date"),
  CONSTRAINT "rosters_rev_nonneg_chk" CHECK ("current_revision" >= 0)
);

CREATE UNIQUE INDEX "rosters_org_id_id_key" ON "rosters"("organization_id", "id");
CREATE INDEX "rosters_org_wp_start_idx" ON "rosters"("organization_id", "workplace_id", "start_date");

ALTER TABLE "rosters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rosters" FORCE ROW LEVEL SECURITY;
CREATE POLICY "rosters_tenant_isolation" ON "rosters"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 4. Immutable roster revision headers
CREATE TABLE "roster_revisions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "roster_id" UUID NOT NULL,
  "revision_number" INTEGER NOT NULL,
  "source_action" TEXT NOT NULL DEFAULT 'PUBLISH',
  "published_by_user_id" UUID NOT NULL,
  "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "summary" JSONB NOT NULL DEFAULT '{}',
  "notes" TEXT,
  CONSTRAINT "roster_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "roster_revisions_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "roster_revisions_org_roster_fkey"
    FOREIGN KEY ("organization_id", "roster_id") REFERENCES "rosters"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "roster_revisions_publisher_fkey"
    FOREIGN KEY ("published_by_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "roster_revisions_num_pos_chk" CHECK ("revision_number" >= 1)
);

CREATE UNIQUE INDEX "roster_revisions_org_id_id_key" ON "roster_revisions"("organization_id", "id");
CREATE UNIQUE INDEX "roster_revisions_org_roster_rev_key" ON "roster_revisions"("organization_id", "roster_id", "revision_number");
CREATE INDEX "roster_revisions_org_roster_pub_idx" ON "roster_revisions"("organization_id", "roster_id", "published_at" DESC);

ALTER TABLE "roster_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roster_revisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "roster_revisions_tenant_isolation" ON "roster_revisions"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 5. Working shift assignments
CREATE TABLE "shift_assignments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "roster_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "work_date" DATE NOT NULL,
  "kind" "AssignmentKind" NOT NULL DEFAULT 'SHIFT',
  "shift_template_id" UUID,
  "timezone" TEXT NOT NULL,
  "start_at_utc" TIMESTAMPTZ(3),
  "end_at_utc" TIMESTAMPTZ(3),
  "crosses_midnight" BOOLEAN NOT NULL DEFAULT false,
  "shift_name" TEXT,
  "shift_type" "ShiftType",
  "start_time_local" TEXT,
  "end_time_local" TEXT,
  "split_segments" JSONB,
  "policy_version_id" UUID,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "shift_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shift_assignments_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_org_roster_fkey"
    FOREIGN KEY ("organization_id", "roster_id") REFERENCES "rosters"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_org_tpl_fkey"
    FOREIGN KEY ("organization_id", "shift_template_id") REFERENCES "shift_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_policy_fkey"
    FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "shift_assignments_window_chk"
    CHECK ("start_at_utc" IS NULL OR "end_at_utc" IS NULL OR "end_at_utc" > "start_at_utc")
);

CREATE UNIQUE INDEX "shift_assignments_org_id_id_key" ON "shift_assignments"("organization_id", "id");
CREATE INDEX "shift_assignments_org_roster_date_idx" ON "shift_assignments"("organization_id", "roster_id", "work_date");
CREATE INDEX "shift_assignments_org_emp_date_idx" ON "shift_assignments"("organization_id", "employee_id", "work_date");

ALTER TABLE "shift_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "shift_assignments_tenant_isolation" ON "shift_assignments"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 6. Append-only published shift assignment snapshots
CREATE TABLE "shift_assignment_revisions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "roster_revision_id" UUID NOT NULL,
  "roster_id" UUID NOT NULL,
  "revision_number" INTEGER NOT NULL,
  "source_action" TEXT NOT NULL DEFAULT 'PUBLISH',
  "shift_assignment_id" UUID,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "work_date" DATE NOT NULL,
  "kind" "AssignmentKind" NOT NULL,
  "shift_template_id" UUID,
  "timezone" TEXT NOT NULL,
  "start_at_utc" TIMESTAMPTZ(3),
  "end_at_utc" TIMESTAMPTZ(3),
  "crosses_midnight" BOOLEAN NOT NULL DEFAULT false,
  "shift_name" TEXT,
  "shift_type" "ShiftType",
  "start_time_local" TEXT,
  "end_time_local" TEXT,
  "split_segments" JSONB,
  "policy_version_id" UUID,
  "resolved_policy_snapshot" JSONB NOT NULL DEFAULT '{}',
  "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shift_assignment_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shift_assignment_revs_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_org_rev_fkey"
    FOREIGN KEY ("organization_id", "roster_revision_id") REFERENCES "roster_revisions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_org_roster_fkey"
    FOREIGN KEY ("organization_id", "roster_id") REFERENCES "rosters"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_org_tpl_fkey"
    FOREIGN KEY ("organization_id", "shift_template_id") REFERENCES "shift_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_assignment_revs_policy_fkey"
    FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "shift_assignment_revs_org_id_id_key" ON "shift_assignment_revisions"("organization_id", "id");
CREATE INDEX "shift_assignment_revs_org_emp_date_idx" ON "shift_assignment_revisions"("organization_id", "employee_id", "work_date");
CREATE INDEX "shift_assignment_revs_org_roster_rev_idx" ON "shift_assignment_revisions"("organization_id", "roster_id", "revision_number");

ALTER TABLE "shift_assignment_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_assignment_revisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "shift_assignment_revs_tenant_isolation" ON "shift_assignment_revisions"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 7. Shift swap requests
CREATE TABLE "shift_swap_requests" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "requester_employee_id" UUID NOT NULL,
  "requester_assignment_id" UUID NOT NULL,
  "requester_work_date" DATE NOT NULL,
  "target_employee_id" UUID NOT NULL,
  "target_assignment_id" UUID NOT NULL,
  "target_work_date" DATE NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "SwapStatus" NOT NULL DEFAULT 'PENDING',
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "decision_note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "shift_swap_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shift_swap_requests_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_req_emp_fkey"
    FOREIGN KEY ("organization_id", "requester_employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_req_asgn_fkey"
    FOREIGN KEY ("organization_id", "requester_assignment_id") REFERENCES "shift_assignments"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_tgt_emp_fkey"
    FOREIGN KEY ("organization_id", "target_employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_tgt_asgn_fkey"
    FOREIGN KEY ("organization_id", "target_assignment_id") REFERENCES "shift_assignments"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "shift_swap_requests_diff_emp_chk" CHECK ("requester_employee_id" <> "target_employee_id")
);

CREATE INDEX "shift_swap_requests_org_status_wp_idx" ON "shift_swap_requests"("organization_id", "status", "workplace_id");

ALTER TABLE "shift_swap_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_swap_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "shift_swap_requests_tenant_isolation" ON "shift_swap_requests"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 8. In-app schedule change notifications
CREATE TABLE "notifications" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "recipient_user_id" UUID,
  "employee_id" UUID,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "status" "NotificationStatus" NOT NULL DEFAULT 'UNREAD',
  "read_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notifications_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notifications_user_fkey"
    FOREIGN KEY ("recipient_user_id") REFERENCES "user_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notifications_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "notifications_org_user_status_idx" ON "notifications"("organization_id", "recipient_user_id", "status", "created_at" DESC);

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "notifications_tenant_isolation" ON "notifications"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
