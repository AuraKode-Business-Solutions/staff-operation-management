-- Phase 7 Migration: Leave types, leave requests, and append-only leave balance ledger.
-- Quantities are stored in fixed-precision hundredths of a day (100 = 1.0 day, 50 = 0.5 day).

CREATE TYPE "LeaveRequestStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
  'CANCEL_REQUESTED',
  'CANCELLED'
);

CREATE TYPE "HalfDaySession" AS ENUM (
  'FULL_DAY',
  'FIRST_HALF',
  'SECOND_HALF'
);

CREATE TYPE "LeaveLedgerEntryType" AS ENUM (
  'OPENING',
  'GRANT',
  'ACCRUAL',
  'ADJUSTMENT',
  'LEAVE_APPROVED',
  'REVERSAL',
  'CARRYOVER'
);

-- 1. Leave types (paid & unpaid)
CREATE TABLE "leave_types" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "is_paid" BOOLEAN NOT NULL DEFAULT true,
  "allow_half_day" BOOLEAN NOT NULL DEFAULT true,
  "max_carryover_hundredths" INTEGER NOT NULL DEFAULT 0,
  "annual_grant_hundredths" INTEGER NOT NULL DEFAULT 0,
  "monthly_accrual_hundredths" INTEGER NOT NULL DEFAULT 0,
  "requires_approval" BOOLEAN NOT NULL DEFAULT true,
  "color" TEXT NOT NULL DEFAULT 'teal',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "leave_types_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_types_nonneg_chk"
    CHECK (
      "max_carryover_hundredths" >= 0
      AND "annual_grant_hundredths" >= 0
      AND "monthly_accrual_hundredths" >= 0
    )
);

CREATE UNIQUE INDEX "leave_types_org_id_id_key" ON "leave_types"("organization_id", "id");
CREATE UNIQUE INDEX "leave_types_org_code_key" ON "leave_types"("organization_id", "code");
CREATE INDEX "leave_types_org_active_idx" ON "leave_types"("organization_id", "is_active");

ALTER TABLE "leave_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "leave_types_tenant_isolation" ON "leave_types"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 2. Leave requests
CREATE TABLE "leave_requests" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "leave_type_id" UUID NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "half_day_session" "HalfDaySession" NOT NULL DEFAULT 'FULL_DAY',
  "total_hundredths" INTEGER NOT NULL,
  "counted_dates" JSONB NOT NULL DEFAULT '[]',
  "skipped_dates" JSONB NOT NULL DEFAULT '[]',
  "reason" TEXT NOT NULL,
  "status" "LeaveRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "decision_note" TEXT,
  "cancel_reason" TEXT,
  "cancelled_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "leave_requests_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_org_type_fkey"
    FOREIGN KEY ("organization_id", "leave_type_id") REFERENCES "leave_types"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_dates_chk"
    CHECK ("end_date" >= "start_date"),
  CONSTRAINT "leave_requests_total_pos_chk"
    CHECK ("total_hundredths" > 0)
);

CREATE UNIQUE INDEX "leave_requests_org_id_id_key" ON "leave_requests"("organization_id", "id");
CREATE INDEX "leave_requests_org_emp_start_idx" ON "leave_requests"("organization_id", "employee_id", "start_date" DESC);
CREATE INDEX "leave_requests_org_wp_status_idx" ON "leave_requests"("organization_id", "workplace_id", "status", "start_date");

ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "leave_requests_tenant_isolation" ON "leave_requests"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 3. Append-only leave balance ledger
CREATE TABLE "leave_ledger_entries" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "leave_type_id" UUID NOT NULL,
  "entry_type" "LeaveLedgerEntryType" NOT NULL,
  "delta_hundredths" INTEGER NOT NULL,
  "effective_date" DATE NOT NULL,
  "leave_request_id" UUID,
  "idempotency_key" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "actor_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leave_ledger_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "leave_ledger_entries_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_ledger_entries_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_ledger_entries_org_type_fkey"
    FOREIGN KEY ("organization_id", "leave_type_id") REFERENCES "leave_types"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "leave_ledger_entries_org_req_fkey"
    FOREIGN KEY ("organization_id", "leave_request_id") REFERENCES "leave_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "leave_ledger_entries_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "leave_ledger_org_emp_type_idem_key"
  ON "leave_ledger_entries"("organization_id", "employee_id", "leave_type_id", "idempotency_key");
CREATE INDEX "leave_ledger_org_emp_type_date_idx"
  ON "leave_ledger_entries"("organization_id", "employee_id", "leave_type_id", "effective_date" DESC);

ALTER TABLE "leave_ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_ledger_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "leave_ledger_entries_tenant_isolation" ON "leave_ledger_entries"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
