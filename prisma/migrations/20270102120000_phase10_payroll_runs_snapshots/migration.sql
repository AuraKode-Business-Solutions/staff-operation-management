-- Phase 10 Migration: Payroll run lifecycle, immutable revision snapshots,
-- employee pay statements, and controlled post-close corrections.

CREATE TYPE "PayrollRunStatus" AS ENUM (
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'CLOSED',
  'REOPENED',
  'SUPERSEDED'
);

CREATE TYPE "PayrollCorrectionMode" AS ENUM (
  'LATER_PERIOD_ADJUSTMENT',
  'REOPENED_REVISION'
);

CREATE TYPE "PayrollCorrectionStatus" AS ENUM (
  'APPLIED',
  'PENDING_RECLOSE'
);

CREATE TABLE "payroll_runs" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID,
  "label" TEXT NOT NULL,
  "period_start" DATE NOT NULL,
  "period_end" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "rounding_rule" TEXT NOT NULL DEFAULT 'HALF_UP' CHECK ("rounding_rule" IN ('HALF_UP', 'HALF_EVEN', 'DOWN', 'UP')),
  "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
  "active_revision_number" INTEGER NOT NULL DEFAULT 0 CHECK ("active_revision_number" >= 0),
  "input_fingerprint" TEXT NOT NULL,
  "reviewed_fingerprint" TEXT,
  "employee_count" INTEGER NOT NULL DEFAULT 0 CHECK ("employee_count" >= 0),
  "blocker_count" INTEGER NOT NULL DEFAULT 0 CHECK ("blocker_count" >= 0),
  "warning_count" INTEGER NOT NULL DEFAULT 0 CHECK ("warning_count" >= 0),
  "total_earned_minor" BIGINT NOT NULL DEFAULT 0,
  "total_adjustments_net_minor" BIGINT NOT NULL DEFAULT 0,
  "total_net_payable_minor" BIGINT NOT NULL DEFAULT 0,
  "total_payments_minor" BIGINT NOT NULL DEFAULT 0,
  "total_advance_outstanding_minor" BIGINT NOT NULL DEFAULT 0,
  "total_remaining_dues_minor" BIGINT NOT NULL DEFAULT 0,
  "latest_draft_snapshot" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "discrepancies_snapshot" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_by_user_id" UUID,
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "review_notes" TEXT,
  "approved_by_user_id" UUID,
  "approved_at" TIMESTAMPTZ(3),
  "approval_notes" TEXT,
  "closed_by_user_id" UUID,
  "closed_at" TIMESTAMPTZ(3),
  "close_notes" TEXT,
  "reopened_by_user_id" UUID,
  "reopened_at" TIMESTAMPTZ(3),
  "reopen_reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_runs_period_order_chk" CHECK ("period_end" >= "period_start"),
  CONSTRAINT "payroll_runs_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_creator_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_approver_fkey"
    FOREIGN KEY ("approved_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_closer_fkey"
    FOREIGN KEY ("closed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_runs_reopener_fkey"
    FOREIGN KEY ("reopened_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payroll_runs_org_id_id_key" ON "payroll_runs"("organization_id", "id");
CREATE INDEX "payroll_runs_org_period_idx" ON "payroll_runs"("organization_id", "period_start" DESC, "period_end");
CREATE INDEX "payroll_runs_org_status_idx" ON "payroll_runs"("organization_id", "status");
-- Prevent duplicate non-superseded runs for the exact same scope and dates.
CREATE UNIQUE INDEX "payroll_runs_active_scope_period_key"
  ON "payroll_runs"(
    "organization_id",
    COALESCE("workplace_id", '00000000-0000-0000-0000-000000000000'::uuid),
    "period_start",
    "period_end"
  )
  WHERE "status" <> 'SUPERSEDED';

ALTER TABLE "payroll_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "payroll_runs_tenant_isolation" ON "payroll_runs"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "payroll_run_revisions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "payroll_run_id" UUID NOT NULL,
  "revision_number" INTEGER NOT NULL CHECK ("revision_number" >= 1),
  "is_current" BOOLEAN NOT NULL DEFAULT TRUE,
  "period_start" DATE NOT NULL,
  "period_end" DATE NOT NULL,
  "timezone" TEXT NOT NULL,
  "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "rounding_rule" TEXT NOT NULL,
  "input_fingerprint" TEXT NOT NULL,
  "employee_count" INTEGER NOT NULL CHECK ("employee_count" >= 0),
  "total_earned_minor" BIGINT NOT NULL,
  "total_adjustments_net_minor" BIGINT NOT NULL,
  "total_net_payable_minor" BIGINT NOT NULL,
  "total_payments_at_close_minor" BIGINT NOT NULL,
  "total_advance_outstanding_minor" BIGINT NOT NULL,
  "total_remaining_dues_at_close_minor" BIGINT NOT NULL,
  "summary_snapshot" JSONB NOT NULL,
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "approved_by_user_id" UUID,
  "approved_at" TIMESTAMPTZ(3),
  "closed_by_user_id" UUID,
  "closed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "close_notes" TEXT,
  "reopen_reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_run_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_run_revisions_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payroll_run_revisions_org_run_fkey"
    FOREIGN KEY ("organization_id", "payroll_run_id") REFERENCES "payroll_runs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_run_revisions_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_run_revisions_approver_fkey"
    FOREIGN KEY ("approved_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payroll_run_revisions_closer_fkey"
    FOREIGN KEY ("closed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payroll_run_revisions_org_id_id_key" ON "payroll_run_revisions"("organization_id", "id");
CREATE UNIQUE INDEX "payroll_run_revisions_org_run_rev_key" ON "payroll_run_revisions"("organization_id", "payroll_run_id", "revision_number");
CREATE INDEX "payroll_run_revisions_org_run_cur_idx" ON "payroll_run_revisions"("organization_id", "payroll_run_id", "is_current");

ALTER TABLE "payroll_run_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_run_revisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "payroll_run_revisions_tenant_isolation" ON "payroll_run_revisions"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "payroll_statements" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "payroll_run_id" UUID NOT NULL,
  "revision_id" UUID NOT NULL,
  "revision_number" INTEGER NOT NULL CHECK ("revision_number" >= 1),
  "employee_id" UUID NOT NULL,
  "employee_code" TEXT NOT NULL,
  "employee_name" TEXT NOT NULL,
  "workplace_id" UUID NOT NULL,
  "workplace_name" TEXT NOT NULL,
  "department_name" TEXT,
  "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "period_start" DATE NOT NULL,
  "period_end" DATE NOT NULL,
  "rate_summary" TEXT NOT NULL,
  "period_calendar_days" INTEGER NOT NULL,
  "eligible_days" INTEGER NOT NULL,
  "regular_minutes_total" INTEGER NOT NULL,
  "approved_overtime_minutes_total" INTEGER NOT NULL,
  "paid_leave_hundredths" INTEGER NOT NULL DEFAULT 0,
  "unpaid_leave_hundredths" INTEGER NOT NULL DEFAULT 0,
  "earned_minor" BIGINT NOT NULL,
  "adjustments_net_minor" BIGINT NOT NULL,
  "additions_minor" BIGINT NOT NULL,
  "deductions_minor" BIGINT NOT NULL,
  "advance_repayments_minor" BIGINT NOT NULL,
  "advances_disbursed_minor" BIGINT NOT NULL,
  "advance_outstanding_minor" BIGINT NOT NULL,
  "net_payable_minor" BIGINT NOT NULL,
  "payments_at_close_minor" BIGINT NOT NULL,
  "remaining_dues_at_close_minor" BIGINT NOT NULL,
  "lines_snapshot" JSONB NOT NULL,
  "rates_snapshot" JSONB NOT NULL,
  "inputs_trace_snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_statements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_statements_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payroll_statements_org_run_fkey"
    FOREIGN KEY ("organization_id", "payroll_run_id") REFERENCES "payroll_runs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_statements_org_rev_fkey"
    FOREIGN KEY ("organization_id", "revision_id") REFERENCES "payroll_run_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_statements_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payroll_statements_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payroll_statements_org_id_id_key" ON "payroll_statements"("organization_id", "id");
CREATE UNIQUE INDEX "payroll_statements_org_rev_emp_key" ON "payroll_statements"("organization_id", "revision_id", "employee_id");
CREATE INDEX "payroll_statements_org_emp_period_idx" ON "payroll_statements"("organization_id", "employee_id", "period_start" DESC);

ALTER TABLE "payroll_statements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_statements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "payroll_statements_tenant_isolation" ON "payroll_statements"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "payroll_corrections" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "payroll_run_id" UUID NOT NULL,
  "base_revision_id" UUID NOT NULL,
  "new_revision_id" UUID,
  "employee_id" UUID,
  "correction_mode" "PayrollCorrectionMode" NOT NULL,
  "status" "PayrollCorrectionStatus" NOT NULL DEFAULT 'APPLIED',
  "entry_type" "FinancialEntryType",
  "amount_minor" BIGINT,
  "currency" CHAR(3),
  "target_period_start" DATE,
  "target_period_end" DATE,
  "ledger_entry_id" UUID,
  "reason" TEXT NOT NULL,
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_corrections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_corrections_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payroll_corrections_org_run_fkey"
    FOREIGN KEY ("organization_id", "payroll_run_id") REFERENCES "payroll_runs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_corrections_org_base_rev_fkey"
    FOREIGN KEY ("organization_id", "base_revision_id") REFERENCES "payroll_run_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_corrections_org_new_rev_fkey"
    FOREIGN KEY ("organization_id", "new_revision_id") REFERENCES "payroll_run_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_corrections_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_corrections_actor_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "payroll_corrections_org_run_idx" ON "payroll_corrections"("organization_id", "payroll_run_id", "created_at" DESC);

ALTER TABLE "payroll_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_corrections" FORCE ROW LEVEL SECURITY;
CREATE POLICY "payroll_corrections_tenant_isolation" ON "payroll_corrections"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
