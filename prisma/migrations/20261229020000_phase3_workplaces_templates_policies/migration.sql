-- Phase 3 Migration: Workplace attendance methods & remote flags,
-- authorized alternate work locations, and typed effective-dated policy versions.

CREATE TYPE "AttendanceMethod" AS ENUM (
  'GEOFENCE',
  'KIOSK',
  'REMOTE',
  'FIELD_VISIT'
);

CREATE TYPE "PolicyDomain" AS ENUM (
  'ATTENDANCE',
  'LEAVE',
  'PAYROLL'
);

CREATE TYPE "PolicyScopeType" AS ENUM (
  'ORGANIZATION',
  'WORKPLACE',
  'DEPARTMENT',
  'EMPLOYEE',
  'SHIFT_ASSIGNMENT'
);

CREATE TYPE "PolicyStatus" AS ENUM (
  'DRAFT',
  'PUBLISHED',
  'ARCHIVED'
);

-- Extend workplaces with remote permission & permitted attendance methods
ALTER TABLE "workplaces"
  ADD COLUMN "allow_remote_attendance" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "permitted_attendance_methods" "AttendanceMethod"[] NOT NULL DEFAULT ARRAY['GEOFENCE']::"AttendanceMethod"[];

-- Authorized alternate work locations per employee (strictly tenant-scoped with composite FKs)
CREATE TABLE "employee_alternate_workplaces" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "effective_from" DATE,
  "effective_to" DATE,
  "reason" TEXT,
  "approved_by_user_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "employee_alternate_workplaces_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employee_alternate_workplaces_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_alternate_workplaces_organization_id_employee_id_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_alternate_workplaces_organization_id_workplace_id_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "employee_alternate_workplaces_approved_by_user_id_fkey"
    FOREIGN KEY ("approved_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "employee_alt_workplaces_date_order_chk"
    CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" >= "effective_from")
);

CREATE UNIQUE INDEX "employee_alt_workplaces_org_emp_wp_key"
  ON "employee_alternate_workplaces"("organization_id", "employee_id", "workplace_id");
CREATE INDEX "employee_alt_workplaces_org_wp_idx"
  ON "employee_alternate_workplaces"("organization_id", "workplace_id");

ALTER TABLE "employee_alternate_workplaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_alternate_workplaces" FORCE ROW LEVEL SECURITY;
CREATE POLICY "employee_alt_workplaces_tenant_isolation" ON "employee_alternate_workplaces"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- Typed, effective-dated policy versions (draft/published/archived)
CREATE TABLE "policy_versions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "domain" "PolicyDomain" NOT NULL DEFAULT 'ATTENDANCE',
  "scope_type" "PolicyScopeType" NOT NULL,
  "scope_id" UUID,
  "name" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PolicyStatus" NOT NULL DEFAULT 'DRAFT',
  "effective_from" DATE NOT NULL,
  "effective_to" DATE,
  "rules" JSONB NOT NULL DEFAULT '{}',
  "author_user_id" UUID NOT NULL,
  "published_by_user_id" UUID,
  "published_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "policy_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "policy_versions_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "policy_versions_author_user_id_fkey"
    FOREIGN KEY ("author_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "policy_versions_published_by_user_id_fkey"
    FOREIGN KEY ("published_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "policy_versions_version_positive_chk" CHECK ("version" >= 1),
  CONSTRAINT "policy_versions_date_order_chk"
    CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
  CONSTRAINT "policy_versions_scope_id_chk"
    CHECK (("scope_type" = 'ORGANIZATION' AND "scope_id" IS NULL) OR ("scope_type" <> 'ORGANIZATION' AND "scope_id" IS NOT NULL))
);

CREATE INDEX "policy_versions_org_domain_status_eff_idx"
  ON "policy_versions"("organization_id", "domain", "status", "effective_from");
CREATE INDEX "policy_versions_org_domain_scope_idx"
  ON "policy_versions"("organization_id", "domain", "scope_type", "scope_id");

ALTER TABLE "policy_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "policy_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "policy_versions_tenant_isolation" ON "policy_versions"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
