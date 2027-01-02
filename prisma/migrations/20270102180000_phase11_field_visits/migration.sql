-- Phase 11 Migration: Field territories, customer/job sites (distinct from shift branches),
-- assigned one-time/recurring visits, and append-only geotagged check-in/out & offline sync events.

CREATE TYPE "FieldVerificationMethod" AS ENUM ('GPS', 'SITE_QR', 'GPS_OR_QR', 'MANUAL_REVIEW');
CREATE TYPE "FieldVisitStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'NEEDS_REVIEW', 'CANCELLED');
CREATE TYPE "FieldEventType" AS ENUM ('CHECK_IN', 'CHECK_OUT');
CREATE TYPE "FieldEventStatus" AS ENUM ('ACCEPTED', 'REJECTED', 'NEEDS_REVIEW');

CREATE TABLE "field_territories" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "workplace_id" UUID,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_territories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_territories_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_territories_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "field_territories_org_id_id_key" ON "field_territories"("organization_id", "id");
CREATE UNIQUE INDEX "field_territories_org_code_key" ON "field_territories"("organization_id", "code");

ALTER TABLE "field_territories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_territories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "field_territories_tenant_isolation" ON "field_territories"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "field_sites" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "territory_id" UUID,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "customer_name" TEXT NOT NULL,
  "address" TEXT,
  "contact_name" TEXT,
  "contact_phone" TEXT,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "geofence_radius_meters" INTEGER NOT NULL DEFAULT 75 CHECK ("geofence_radius_meters" >= 10 AND "geofence_radius_meters" <= 5000),
  "verification_method" "FieldVerificationMethod" NOT NULL DEFAULT 'GPS_OR_QR',
  "site_qr_token_hash" TEXT,
  "site_qr_hint" TEXT,
  "require_photo" BOOLEAN NOT NULL DEFAULT FALSE,
  "require_sign_off" BOOLEAN NOT NULL DEFAULT FALSE,
  "counts_for_attendance" BOOLEAN NOT NULL DEFAULT FALSE,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_sites_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_sites_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_sites_org_territory_fkey"
    FOREIGN KEY ("organization_id", "territory_id") REFERENCES "field_territories"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "field_sites_org_id_id_key" ON "field_sites"("organization_id", "id");
CREATE UNIQUE INDEX "field_sites_org_code_key" ON "field_sites"("organization_id", "code");
CREATE INDEX "field_sites_org_territory_idx" ON "field_sites"("organization_id", "territory_id");

ALTER TABLE "field_sites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_sites" FORCE ROW LEVEL SECURITY;
CREATE POLICY "field_sites_tenant_isolation" ON "field_sites"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "field_visits" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "site_id" UUID NOT NULL,
  "territory_id" UUID,
  "assigned_employee_id" UUID NOT NULL,
  "workplace_id" UUID,
  "scheduled_date" DATE NOT NULL,
  "window_start_local" TEXT,
  "window_end_local" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "instructions" TEXT,
  "status" "FieldVisitStatus" NOT NULL DEFAULT 'ASSIGNED',
  "assignment_version" INTEGER NOT NULL DEFAULT 1 CHECK ("assignment_version" >= 1),
  "recurrence_group_id" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "check_in_at" TIMESTAMPTZ(3),
  "check_out_at" TIMESTAMPTZ(3),
  "last_event_status" "FieldEventStatus",
  "review_reason" TEXT,
  "cancel_reason" TEXT,
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "decision_note" TEXT,
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_visits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_visits_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_visits_org_site_fkey"
    FOREIGN KEY ("organization_id", "site_id") REFERENCES "field_sites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "field_visits_org_territory_fkey"
    FOREIGN KEY ("organization_id", "territory_id") REFERENCES "field_territories"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "field_visits_org_emp_fkey"
    FOREIGN KEY ("organization_id", "assigned_employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_visits_org_wp_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "field_visits_creator_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_visits_reviewer_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "field_visits_org_id_id_key" ON "field_visits"("organization_id", "id");
CREATE UNIQUE INDEX "field_visits_org_idem_key" ON "field_visits"("organization_id", "idempotency_key");
CREATE INDEX "field_visits_org_date_status_idx" ON "field_visits"("organization_id", "scheduled_date", "status");
CREATE INDEX "field_visits_org_emp_date_idx" ON "field_visits"("organization_id", "assigned_employee_id", "scheduled_date");

ALTER TABLE "field_visits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_visits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "field_visits_tenant_isolation" ON "field_visits"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

CREATE TABLE "field_visit_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "visit_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "client_event_id" TEXT NOT NULL,
  "event_type" "FieldEventType" NOT NULL,
  "method_used" TEXT NOT NULL,
  "captured_at_utc" TIMESTAMPTZ(3) NOT NULL,
  "received_at_utc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "is_offline_sync" BOOLEAN NOT NULL DEFAULT FALSE,
  "location_status" "LocationStatus" NOT NULL,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "accuracy_meters" DOUBLE PRECISION,
  "distance_meters" INTEGER,
  "geofence_radius_meters" INTEGER,
  "verification_status" "FieldEventStatus" NOT NULL,
  "decision_reason" TEXT NOT NULL,
  "conflict_code" TEXT,
  "expected_assignment_version" INTEGER,
  "is_simulated_location" BOOLEAN NOT NULL DEFAULT FALSE,
  "photo_data_url" TEXT,
  "sign_off_name" TEXT,
  "sign_off_note" TEXT,
  "note" TEXT,
  "attendance_punch_event_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_visit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_visit_events_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_visit_events_org_visit_fkey"
    FOREIGN KEY ("organization_id", "visit_id") REFERENCES "field_visits"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_visit_events_org_emp_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "field_visit_events_org_client_key" ON "field_visit_events"("organization_id", "client_event_id");
CREATE INDEX "field_visit_events_org_visit_ts_idx" ON "field_visit_events"("organization_id", "visit_id", "captured_at_utc" DESC);

ALTER TABLE "field_visit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_visit_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "field_visit_events_tenant_isolation" ON "field_visit_events"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
