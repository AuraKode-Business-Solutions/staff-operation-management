-- Phase 8 Migration: Shared branch kiosk pairing/revocation, employee PIN/badge
-- credentials, offline capture metadata on punch events, and POS attendance adapter.

ALTER TYPE "AttendanceRequestType" ADD VALUE IF NOT EXISTS 'KIOSK_OFFLINE_REVIEW';
ALTER TYPE "AttendanceRequestType" ADD VALUE IF NOT EXISTS 'POS_SYNC_REVIEW';

-- 1. Extend device_registrations for pairing, token auth, and revocation
ALTER TABLE "device_registrations"
  ADD COLUMN IF NOT EXISTS "pairing_code_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "pairing_token_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "pairing_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "paired_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "revoked_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "revoked_by_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "revoked_reason" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "device_registrations_org_id_id_key"
  ON "device_registrations"("organization_id", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "device_registrations_pairing_token_hash_key"
  ON "device_registrations"("pairing_token_hash");

ALTER TABLE "device_registrations"
  ADD CONSTRAINT "device_registrations_revoked_by_fkey"
  FOREIGN KEY ("revoked_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 2. Extend attendance_punch_events with offline capture/receipt timestamps, device & POS channel
ALTER TABLE "attendance_punch_events"
  ADD COLUMN IF NOT EXISTS "device_id" UUID,
  ADD COLUMN IF NOT EXISTS "captured_at_utc" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "received_at_utc" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "source_channel" TEXT NOT NULL DEFAULT 'MOBILE',
  ADD COLUMN IF NOT EXISTS "external_ref" TEXT;

ALTER TABLE "attendance_punch_events"
  ADD CONSTRAINT "attendance_punch_events_org_device_fkey"
  FOREIGN KEY ("organization_id", "device_id") REFERENCES "device_registrations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Non-PII hash-indexed route lookup table for kiosk/POS bootstrap under FORCE RLS
CREATE TABLE "device_secret_routes" (
  "id" UUID NOT NULL,
  "secret_hash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "organization_id" UUID NOT NULL,
  "target_id" UUID NOT NULL,
  "expires_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "device_secret_routes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "device_secret_routes_secret_hash_key" ON "device_secret_routes"("secret_hash");
CREATE INDEX "device_secret_routes_org_target_idx" ON "device_secret_routes"("organization_id", "target_id");

ALTER TABLE "device_secret_routes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_secret_routes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "device_secret_routes_select" ON "device_secret_routes"
  FOR SELECT
  USING (
    "organization_id" = "current_tenant_organization_id"()
    OR (
      NULLIF(current_setting('app.device_secret_hash', true), '') IS NOT NULL
      AND "secret_hash" = current_setting('app.device_secret_hash', true)
    )
  );
CREATE POLICY "device_secret_routes_insert" ON "device_secret_routes"
  FOR INSERT
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "device_secret_routes_update" ON "device_secret_routes"
  FOR UPDATE
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "device_secret_routes_delete" ON "device_secret_routes"
  FOR DELETE
  USING ("organization_id" = "current_tenant_organization_id"());

-- 4. Employee kiosk credentials (scrypt PIN hash + SHA-256 badge hash)
CREATE TABLE "employee_credentials" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "pin_hash" TEXT,
  "badge_code_hash" TEXT,
  "badge_last4" TEXT,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(3),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "employee_credentials_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employee_credentials_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_credentials_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "employee_credentials_org_emp_key" ON "employee_credentials"("organization_id", "employee_id");
CREATE UNIQUE INDEX "employee_credentials_org_badge_key" ON "employee_credentials"("organization_id", "badge_code_hash");

ALTER TABLE "employee_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_credentials" FORCE ROW LEVEL SECURITY;
CREATE POLICY "employee_credentials_tenant_isolation" ON "employee_credentials"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 5. POS integration device mappings
CREATE TABLE "pos_integration_mappings" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'SANDBOX_POS',
  "external_device_id" TEXT NOT NULL,
  "workplace_id" UUID NOT NULL,
  "device_id" UUID,
  "api_key_hash" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "pos_integration_mappings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_integration_mappings_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pos_integration_mappings_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_integration_mappings_org_dev_fkey"
    FOREIGN KEY ("organization_id", "device_id") REFERENCES "device_registrations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_device_mappings_org_prov_ext_key"
  ON "pos_integration_mappings"("organization_id", "provider", "external_device_id");

ALTER TABLE "pos_integration_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_integration_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "pos_integration_mappings_tenant_isolation" ON "pos_integration_mappings"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 6. POS employee mappings
CREATE TABLE "pos_employee_mappings" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'SANDBOX_POS',
  "external_employee_id" TEXT NOT NULL,
  "employee_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "pos_employee_mappings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_employee_mappings_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pos_employee_mappings_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_employee_mappings_org_prov_ext_key"
  ON "pos_employee_mappings"("organization_id", "provider", "external_employee_id");

ALTER TABLE "pos_employee_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_employee_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "pos_employee_mappings_tenant_isolation" ON "pos_employee_mappings"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- 7. POS ingestion idempotency log
CREATE TABLE "pos_sync_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "external_event_id" TEXT NOT NULL,
  "external_device_id" TEXT NOT NULL,
  "external_employee_id" TEXT NOT NULL,
  "direction" "PunchDirection" NOT NULL,
  "captured_at_utc" TIMESTAMPTZ(3) NOT NULL,
  "received_at_utc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL,
  "error_reason" TEXT,
  "punch_event_id" UUID,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_sync_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_sync_events_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_sync_events_org_prov_evt_key"
  ON "pos_sync_events"("organization_id", "provider", "external_event_id");
CREATE INDEX "pos_sync_events_org_received_idx"
  ON "pos_sync_events"("organization_id", "received_at_utc" DESC);

ALTER TABLE "pos_sync_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_sync_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "pos_sync_events_tenant_isolation" ON "pos_sync_events"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
