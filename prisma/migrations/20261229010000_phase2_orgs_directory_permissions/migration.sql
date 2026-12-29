-- Phase 2 Migration: Better Auth database sessions, organization invites,
-- staff profile fields, RLS enforcement, and SECURITY DEFINER lookup helpers.

CREATE TYPE "InviteStatus" AS ENUM (
  'PENDING',
  'ACCEPTED',
  'REVOKED',
  'EXPIRED'
);

-- Extend user_accounts for Better Auth compatibility
ALTER TABLE "user_accounts"
  ADD COLUMN "email_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "image" TEXT;

-- Extend employees with directory profile and deactivation metadata
ALTER TABLE "employees"
  ADD COLUMN "email" TEXT,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "job_title" TEXT,
  ADD COLUMN "deactivated_at" TIMESTAMPTZ(3),
  ADD COLUMN "deactivation_reason" TEXT;

CREATE UNIQUE INDEX "employees_org_id_email_key"
  ON "employees"("organization_id", "email");

-- Better Auth database-backed sessions (stores server-authoritative active_organization_id)
CREATE TABLE "auth_sessions" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "ip_address" TEXT,
  "user_agent" TEXT,
  "active_organization_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_sessions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "auth_sessions_token_key" ON "auth_sessions"("token");
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions"("user_id");

-- Better Auth accounts (stores password hashes for credential auth)
CREATE TABLE "auth_accounts" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "account_id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "access_token" TEXT,
  "refresh_token" TEXT,
  "id_token" TEXT,
  "access_token_expires_at" TIMESTAMPTZ(3),
  "refresh_token_expires_at" TIMESTAMPTZ(3),
  "scope" TEXT,
  "password" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_accounts_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "auth_accounts_provider_account_key"
  ON "auth_accounts"("provider_id", "account_id");
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts"("user_id");

-- Better Auth verification tokens
CREATE TABLE "auth_verifications" (
  "id" UUID NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "auth_verifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "auth_verifications_identifier_idx"
  ON "auth_verifications"("identifier");

-- Tenant-owned organization invites (strictly protected by RLS)
CREATE TABLE "organization_invites" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "role" "OrganizationRole" NOT NULL,
  "workplace_id" UUID,
  "employee_id" UUID,
  "token_hash" TEXT NOT NULL,
  "status" "InviteStatus" NOT NULL DEFAULT 'PENDING',
  "invited_by_user_id" UUID NOT NULL,
  "accepted_by_user_id" UUID,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "accepted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "organization_invites_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_invites_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_invites_organization_id_workplace_id_fkey"
    FOREIGN KEY ("organization_id", "workplace_id") REFERENCES "workplaces"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_invites_organization_id_employee_id_fkey"
    FOREIGN KEY ("organization_id", "employee_id") REFERENCES "employees"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_invites_invited_by_user_id_fkey"
    FOREIGN KEY ("invited_by_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_invites_accepted_by_user_id_fkey"
    FOREIGN KEY ("accepted_by_user_id") REFERENCES "user_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_invites_token_hash_key"
  ON "organization_invites"("token_hash");
CREATE INDEX "organization_invites_org_status_idx"
  ON "organization_invites"("organization_id", "status");
CREATE INDEX "organization_invites_org_email_idx"
  ON "organization_invites"("organization_id", "email");

-- Enable and FORCE Row-Level Security on organization_invites
ALTER TABLE "organization_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_invites" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organization_invites_tenant_isolation" ON "organization_invites"
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());

-- Narrow SECURITY DEFINER helpers for cross-tenant bootstrap flows under NOBYPASSRLS.
-- Owned by the migration role (table owner). Notice `organizations`, `organization_memberships`,
-- and `organization_invites` use FORCE ROW LEVEL SECURITY, so functions owned by a non-bypassrls
-- owner still evaluate RLS unless the owner has BYPASSRLS or a dedicated row policy.
-- To keep FORCE RLS intact for app_runtime while allowing ONLY these exact scoped lookups:
CREATE POLICY "organizations_self_membership_select" ON "organizations"
  FOR SELECT
  USING (
    "id" = "current_tenant_organization_id"()
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM "organization_memberships" m
        WHERE m."organization_id" = "organizations"."id"
          AND m."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::UUID
          AND m."status" = 'ACTIVE'
      )
    )
  );

DROP POLICY "organizations_tenant_isolation" ON "organizations";
CREATE POLICY "organizations_tenant_write" ON "organizations"
  FOR INSERT
  WITH CHECK ("id" = "current_tenant_organization_id"());
CREATE POLICY "organizations_tenant_update" ON "organizations"
  FOR UPDATE
  USING ("id" = "current_tenant_organization_id"())
  WITH CHECK ("id" = "current_tenant_organization_id"());
CREATE POLICY "organizations_tenant_delete" ON "organizations"
  FOR DELETE
  USING ("id" = "current_tenant_organization_id"());

CREATE POLICY "memberships_self_user_select" ON "organization_memberships"
  FOR SELECT
  USING (
    "organization_id" = "current_tenant_organization_id"()
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')::UUID
      AND "status" = 'ACTIVE'
    )
  );

DROP POLICY "organization_memberships_tenant_isolation" ON "organization_memberships";
CREATE POLICY "memberships_tenant_insert" ON "organization_memberships"
  FOR INSERT
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "memberships_tenant_update" ON "organization_memberships"
  FOR UPDATE
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "memberships_tenant_delete" ON "organization_memberships"
  FOR DELETE
  USING ("organization_id" = "current_tenant_organization_id"());

-- Exact-hash lookup policy so an invited user can inspect/accept their own invite link
-- without listing other organizations' invites.
CREATE POLICY "invites_exact_token_hash_select" ON "organization_invites"
  FOR SELECT
  USING (
    "organization_id" = "current_tenant_organization_id"()
    OR (
      NULLIF(current_setting('app.invite_token_hash', true), '') IS NOT NULL
      AND "token_hash" = current_setting('app.invite_token_hash', true)
    )
  );

DROP POLICY "organization_invites_tenant_isolation" ON "organization_invites";
CREATE POLICY "invites_tenant_insert" ON "organization_invites"
  FOR INSERT
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "invites_tenant_update" ON "organization_invites"
  FOR UPDATE
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "invites_tenant_delete" ON "organization_invites"
  FOR DELETE
  USING ("organization_id" = "current_tenant_organization_id"());

-- Allow workplace name lookup only when reading one's own active membership scope.
CREATE POLICY "workplaces_self_membership_select" ON "workplaces"
  FOR SELECT
  USING (
    "organization_id" = "current_tenant_organization_id"()
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM "organization_memberships" m
        WHERE m."organization_id" = "workplaces"."organization_id"
          AND m."workplace_id" = "workplaces"."id"
          AND m."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::UUID
          AND m."status" = 'ACTIVE'
      )
    )
  );

DROP POLICY "workplaces_tenant_isolation" ON "workplaces";
CREATE POLICY "workplaces_tenant_insert" ON "workplaces"
  FOR INSERT
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "workplaces_tenant_update" ON "workplaces"
  FOR UPDATE
  USING ("organization_id" = "current_tenant_organization_id"())
  WITH CHECK ("organization_id" = "current_tenant_organization_id"());
CREATE POLICY "workplaces_tenant_delete" ON "workplaces"
  FOR DELETE
  USING ("organization_id" = "current_tenant_organization_id"());
