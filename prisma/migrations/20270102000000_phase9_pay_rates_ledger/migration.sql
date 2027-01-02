-- Phase 9 Migration: Effective-dated employee pay rates & append-only employee financial ledger.
-- All monetary amounts use BIGINT integer minor units (e.g. paise for INR, cents for USD).

CREATE TYPE "PayRateType" AS ENUM ('MONTHLY', 'HOURLY');
CREATE TYPE "ProrationMethod" AS ENUM ('CALENDAR_DAYS', 'WORKING_DAYS', 'FIXED_30_DAYS');
CREATE TYPE "FinancialEntryClass" AS ENUM ('WAGE', 'ADJUSTMENT', 'PAYMENT');
CREATE TYPE "FinancialEntryType" AS ENUM (
  'REGULAR_EARNINGS',
  'OVERTIME_EARNINGS',
  'UNPAID_LEAVE_DEDUCTION',
  'ALLOWANCE',
  'INCENTIVE',
  'DEDUCTION',
  'ADVANCE_DISBURSED',
  'ADVANCE_REPAYMENT',
  'REIMBURSEMENT',
  'PARTIAL_PAYMENT',
  'SALARY_SETTLEMENT'
);

CREATE TABLE "employee_pay_rates" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "rate_type" "PayRateType" NOT NULL,
  "amount_minor" BIGINT NOT NULL CHECK ("amount_minor" > 0),
  "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "overtime_multiplier_bps" INTEGER NOT NULL DEFAULT 15000 CHECK ("overtime_multiplier_bps" >= 10000 AND "overtime_multiplier_bps" <= 50000),
  "standard_daily_minutes" INTEGER NOT NULL DEFAULT 480 CHECK ("standard_daily_minutes" > 0 AND "standard_daily_minutes" <= 1440),
  "proration_method" "ProrationMethod" NOT NULL DEFAULT 'CALENDAR_DAYS',
  "rounding_rule" TEXT NOT NULL DEFAULT 'HALF_UP' CHECK ("rounding_rule" IN ('HALF_UP', 'HALF_EVEN', 'DOWN', 'UP')),
  "effective_from" DATE NOT NULL,
  "effective_to" DATE,
  "reason" TEXT NOT NULL DEFAULT 'Initial rate',
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_pay_rates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employee_pay_rates_date_order_chk" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
  CONSTRAINT "employee_pay_rates_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_pay_rates_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_pay_rates_creator_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "employee_pay_rates_org_id_id_key" ON "employee_pay_rates"("organization_id", "id");
CREATE INDEX "employee_pay_rates_org_emp_eff_idx" ON "employee_pay_rates"("organization_id", "employee_id", "effective_from" DESC);

ALTER TABLE "employee_pay_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_pay_rates" FORCE ROW LEVEL SECURITY;
CREATE POLICY "employee_pay_rates_tenant_isolation" ON "employee_pay_rates"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "employee_financial_ledger_entries" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "entry_class" "FinancialEntryClass" NOT NULL,
  "entry_type" "FinancialEntryType" NOT NULL,
  "amount_minor" BIGINT NOT NULL CHECK ("amount_minor" <> 0),
  "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "effective_date" DATE NOT NULL,
  "period_start" DATE,
  "period_end" DATE,
  "description" TEXT NOT NULL,
  "reference" TEXT,
  "source_type" TEXT,
  "source_id" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "actor_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_financial_ledger_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "emp_fin_ledger_period_order_chk" CHECK ("period_end" IS NULL OR "period_start" IS NULL OR "period_end" >= "period_start"),
  CONSTRAINT "emp_fin_ledger_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "emp_fin_ledger_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "emp_fin_ledger_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "emp_fin_ledger_org_idem_key" ON "employee_financial_ledger_entries"("organization_id", "idempotency_key");
CREATE INDEX "emp_fin_ledger_org_emp_date_idx" ON "employee_financial_ledger_entries"("organization_id", "employee_id", "effective_date" DESC);
CREATE INDEX "emp_fin_ledger_org_emp_period_idx" ON "employee_financial_ledger_entries"("organization_id", "employee_id", "period_start", "period_end");

ALTER TABLE "employee_financial_ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_financial_ledger_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "emp_fin_ledger_tenant_isolation" ON "employee_financial_ledger_entries"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
