-- Phase 1 Foundation Migration
-- Includes:
--   - Core tenant boundary tables (organizations, organization_capabilities, workplaces, departments)
--   - Identity placeholder & linkage tables (user_accounts, organization_memberships, employees)
--   - Kiosk device registration table (device_registrations)
--   - System audit events & worker heartbeat proof table
--   - Composite tenant-aware foreign keys preventing cross-tenant references
--   - Domain check constraints (currency, geofence radius, date ranges, rounding rule)
--   - PostgreSQL Row-Level Security (RLS) enforcing transaction-local `app.current_organization_id`

-- Create Enums
CREATE TYPE "IndustryTemplate" AS ENUM (
  'OFFICE',
  'RETAIL',
  'WAREHOUSE_DISTRIBUTION',
  'HOSPITALITY',
  'FIELD_SALES_SERVICES'
);

CREATE TYPE "RoundingRule" AS ENUM (
  'HALF_UP',
  'HALF_EVEN',
  'DOWN',
  'UP'
);

CREATE TYPE "CapabilityKey" AS ENUM (
  'employee_portal',
  'shifts',
  'geofence',
  'breaks',
  'kiosk',
  'field_sales',
  'leave',
  'expenses',
  'payroll'
);

CREATE TYPE "WorkplaceType" AS ENUM (
  'OFFICE',
  'RETAIL_BRANCH',
  'WAREHOUSE',
  'FIELD_TERRITORY',
  'CUSTOMER_SITE'
);

CREATE TYPE "AccountStatus" AS ENUM (
  'ACTIVE',
  'INACTIVE',
  'INVITED'
);

CREATE TYPE "OrganizationRole" AS ENUM (
  'OWNER',
  'ADMIN',
  'MANAGER',
  'HR_PAYROLL',
  'FINANCE',
  'EMPLOYEE',
  'FIELD_REP'
);

CREATE TYPE "MembershipStatus" AS ENUM (
  'ACTIVE',
  'INACTIVE'
);

CREATE TYPE "EmploymentType" AS ENUM (
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'FIELD'
);

CREATE TYPE "DeviceType" AS ENUM (
  'KIOSK'
);

CREATE TYPE "DeviceStatus" AS ENUM (
  'CONNECTED',
  'DISCONNECTED',
  'REVOKED'
);

CREATE TYPE "ActorType" AS ENUM (
  'USER',
  'DEVICE',
  'SYSTEM',
  'WORKER'
);

-- Create Tables
CREATE TABLE "organizations" (
  "id" UUID NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "industry_template" "IndustryTemplate" NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "currency" CHAR(3) NOT NULL DEFAULT 'INR',
  "rounding_rule" "RoundingRule" NOT NULL DEFAULT 'HALF_UP',
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "organizations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organizations_currency_iso_chk" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "organizations_slug_format_chk" CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

CREATE TABLE "organization_capabilities" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "capability_key" "CapabilityKey" NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "organization_capabilities_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_capabilities_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_capabilities_org_key_unique"
  ON "organization_capabilities"("organization_id", "capability_key");

CREATE TABLE "workplaces" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" "WorkplaceType" NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "geofence_radius_meters" INTEGER NOT NULL DEFAULT 50,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "workplaces_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workplaces_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workplaces_geofence_positive_chk" CHECK ("geofence_radius_meters" > 0),
  CONSTRAINT "workplaces_lat_range_chk" CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
  CONSTRAINT "workplaces_lng_range_chk" CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180)),
  CONSTRAINT "workplaces_coords_pair_chk" CHECK (("latitude" IS NULL) = ("longitude" IS NULL))
);

CREATE UNIQUE INDEX "workplaces_org_id_id_key" ON "workplaces"("organization_id", "id");
CREATE UNIQUE INDEX "workplaces_org_id_code_key" ON "workplaces"("organization_id", "code");
CREATE INDEX "workplaces_org_type_idx" ON "workplaces"("organization_id", "type");

CREATE TABLE "departments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "departments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "departments_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "departments_org_id_id_key" ON "departments"("organization_id", "id");
CREATE UNIQUE INDEX "departments_org_id_code_key" ON "departments"("organization_id", "code");

CREATE TABLE "user_accounts" (
  "id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "user_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_accounts_email_key" ON "user_accounts"("email");

CREATE TABLE "organization_memberships" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "role" "OrganizationRole" NOT NULL,
  "workplace_id" UUID,
  "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "organization_memberships_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_memberships_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_memberships_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_memberships_organization_id_workplace_id_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_memberships_org_user_key"
  ON "organization_memberships"("organization_id", "user_id");
CREATE INDEX "organization_memberships_user_idx"
  ON "organization_memberships"("user_id");
CREATE INDEX "organization_memberships_org_role_idx"
  ON "organization_memberships"("organization_id", "role");

CREATE TABLE "employees" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "user_id" UUID,
  "employee_code" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "employment_type" "EmploymentType" NOT NULL,
  "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
  "primary_workplace_id" UUID NOT NULL,
  "department_id" UUID,
  "manager_employee_id" UUID,
  "join_date" DATE NOT NULL,
  "exit_date" DATE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "employees_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employees_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employees_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "employees_organization_id_primary_workplace_id_fkey"
    FOREIGN KEY ("organization_id", "primary_workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "employees_organization_id_department_id_fkey"
    FOREIGN KEY ("organization_id", "department_id") REFERENCES "departments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "employees_date_order_chk" CHECK ("exit_date" IS NULL OR "exit_date" >= "join_date"),
  CONSTRAINT "employees_not_self_manager_chk" CHECK ("manager_employee_id" IS NULL OR "manager_employee_id" <> "id")
);

CREATE UNIQUE INDEX "employees_org_id_id_key" ON "employees"("organization_id", "id");
CREATE UNIQUE INDEX "employees_org_id_code_key" ON "employees"("organization_id", "employee_code");
CREATE UNIQUE INDEX "employees_org_id_user_id_key" ON "employees"("organization_id", "user_id");
CREATE INDEX "employees_org_status_workplace_idx" ON "employees"("organization_id", "status", "primary_workplace_id");

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_organization_id_manager_employee_id_fkey"
  FOREIGN KEY ("organization_id", "manager_employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "device_registrations" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID NOT NULL,
  "device_code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "type" "DeviceType" NOT NULL DEFAULT 'KIOSK',
  "status" "DeviceStatus" NOT NULL DEFAULT 'DISCONNECTED',
  "last_heartbeat_at" TIMESTAMPTZ(3),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "device_registrations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "device_registrations_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "device_registrations_organization_id_workplace_id_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "device_registrations_org_code_key"
  ON "device_registrations"("organization_id", "device_code");
CREATE INDEX "device_registrations_org_status_idx"
  ON "device_registrations"("organization_id", "status");

CREATE TABLE "system_audit_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID,
  "actor_type" "ActorType" NOT NULL,
  "actor_id" TEXT,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "correlation_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "system_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "system_audit_events_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "system_audit_events_org_created_idx"
  ON "system_audit_events"("organization_id", "created_at" DESC);
CREATE INDEX "system_audit_events_entity_idx"
  ON "system_audit_events"("entity_type", "entity_id");

CREATE TABLE "worker_heartbeats" (
  "id" UUID NOT NULL,
  "worker_id" TEXT NOT NULL,
  "job_name" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "worker_heartbeats_recorded_at_idx" ON "worker_heartbeats"("recorded_at" DESC);

-- Helper for tenant-local RLS context (fails closed when unset or empty).
CREATE OR REPLACE FUNCTION "current_tenant_organization_id"()
RETURNS UUID
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::UUID
$$;

-- Enable and FORCE Row-Level Security on tenant-owned tables.
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organizations_tenant_isolation" ON "organizations"
  USING ("id" = "current_tenant_organization_id"())
  WITH CHECK ("id" = "current_tenant_organization_id"());

ALTER TABLE "organization_capabilities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_capabilities" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organization_capabilities_tenant_isolation" ON "organization_capabilities"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "workplaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workplaces" FORCE ROW LEVEL SECURITY;
CREATE POLICY "workplaces_tenant_isolation" ON "workplaces"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "departments_tenant_isolation" ON "departments"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "organization_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_memberships" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organization_memberships_tenant_isolation" ON "organization_memberships"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "employees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employees" FORCE ROW LEVEL SECURITY;
CREATE POLICY "employees_tenant_isolation" ON "employees"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "device_registrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_registrations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "device_registrations_tenant_isolation" ON "device_registrations"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

ALTER TABLE "system_audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "system_audit_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "system_audit_events_tenant_isolation" ON "system_audit_events"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
