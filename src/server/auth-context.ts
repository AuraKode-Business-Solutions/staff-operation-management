/**
 * Server-authoritative session and active organization context resolution.
 *
 * Tenant context is derived exclusively from the verified Better Auth database session
 * (`auth_sessions.active_organization_id`) re-validated against active memberships in PostgreSQL.
 * Client query parameters or custom headers are NEVER trusted to select a tenant.
 */

import { headers } from "next/headers";
import type { OrganizationRole } from "@prisma/client";
import { getAuth } from "./auth";
import { getPrisma } from "./db";
import { AppError } from "./errors";
import { withTenantContext, withUserContext } from "./tenant";
import {
  assertPermission,
  type ActorScope,
  type Permission,
} from "../modules/auth/permissions";

export interface UserMembershipSummary {
  membershipId: string;
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  industryTemplate: string;
  timezone: string;
  currency: string;
  role: OrganizationRole;
  workplaceId: string | null;
  workplaceName: string | null;
  hasLinkedEmployee?: boolean;
}

export interface SessionContext {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  activeOrganizationId: string | null;
  activeLinkedEmployeeId: string | null;
  memberships: UserMembershipSummary[];
  activeMembership: UserMembershipSummary | null;
}

export interface OrgActorContext extends ActorScope {
  sessionId: string;
  email: string;
  displayName: string;
  membership: UserMembershipSummary;
  memberships: UserMembershipSummary[];
}

export async function loadUserMemberships(
  userId: string,
): Promise<UserMembershipSummary[]> {
  const prisma = getPrisma();
  return withUserContext(prisma, userId, async (tx) => {
    const rows = await tx.organizationMembership.findMany({
      where: {
        userId,
        status: "ACTIVE",
      },
      include: {
        organization: {
          select: {
            id: true,
            slug: true,
            name: true,
            industryTemplate: true,
            timezone: true,
            currency: true,
          },
        },
        workplace: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return rows.map((row) => ({
      membershipId: row.id,
      organizationId: row.organization.id,
      organizationSlug: row.organization.slug,
      organizationName: row.organization.name,
      industryTemplate: row.organization.industryTemplate,
      timezone: row.organization.timezone,
      currency: row.organization.currency,
      role: row.role,
      workplaceId: row.workplaceId,
      workplaceName: row.workplace?.name ?? null,
    }));
  });
}

export async function getSessionContext(
  requestHeaders?: Headers,
): Promise<SessionContext | null> {
  const resolvedHeaders = requestHeaders ?? (await headers());
  const auth = getAuth();
  const sessionResult = await auth.api.getSession({
    headers: resolvedHeaders,
  });

  if (!sessionResult) {
    return null;
  }

  const prisma = getPrisma();
  const userRow = await prisma.userAccount.findUnique({
    where: { id: sessionResult.user.id },
    select: { id: true, email: true, displayName: true, status: true },
  });

  if (!userRow || userRow.status !== "ACTIVE") {
    return null;
  }

  const memberships = await loadUserMemberships(userRow.id);
  const rawActiveOrgId =
    (sessionResult.session as { activeOrganizationId?: string | null })
      .activeOrganizationId ?? null;

  let activeMembership =
    memberships.find((m) => m.organizationId === rawActiveOrgId) ?? null;

  // If the session points to an org where the user no longer has an active membership,
  // immediately clear it in the database (never fall back silently to stale access).
  if (rawActiveOrgId && !activeMembership) {
    await prisma.authSession.update({
      where: { id: sessionResult.session.id },
      data: { activeOrganizationId: null },
    });
  }

  // On fresh login with no active org yet, auto-select the user's first active membership.
  if (!rawActiveOrgId && memberships.length > 0 && memberships[0]) {
    activeMembership = memberships[0];
    await prisma.authSession.update({
      where: { id: sessionResult.session.id },
      data: { activeOrganizationId: activeMembership.organizationId },
    });
  }

  let activeLinkedEmployeeId: string | null = null;
  if (activeMembership) {
    const emp = await withTenantContext(
      prisma,
      activeMembership.organizationId,
      (tx) =>
        tx.employee.findFirst({
          where: {
            organizationId: activeMembership!.organizationId,
            userId: userRow.id,
          },
          select: { id: true },
        }),
    );
    activeLinkedEmployeeId = emp?.id ?? null;
    activeMembership.hasLinkedEmployee = Boolean(emp);
  }

  return {
    sessionId: sessionResult.session.id,
    userId: userRow.id,
    email: userRow.email,
    displayName: userRow.displayName,
    activeOrganizationId: activeMembership?.organizationId ?? null,
    activeLinkedEmployeeId,
    memberships,
    activeMembership,
  };
}

export async function requireSessionContext(
  requestHeaders?: Headers,
): Promise<SessionContext> {
  const ctx = await getSessionContext(requestHeaders);
  if (!ctx) {
    throw new AppError("UNAUTHORIZED", "Authentication is required.");
  }
  return ctx;
}

export async function requireOrgContext(
  requestHeaders?: Headers,
): Promise<OrgActorContext> {
  const ctx = await requireSessionContext(requestHeaders);
  if (!ctx.activeMembership) {
    throw new AppError(
      "FORBIDDEN",
      "No active organization selected. Create or accept an organization invite first.",
    );
  }
  return {
    sessionId: ctx.sessionId,
    userId: ctx.userId,
    email: ctx.email,
    displayName: ctx.displayName,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
    membership: ctx.activeMembership,
    memberships: ctx.memberships,
  };
}

export async function requirePermission(
  permission: Permission,
  requestHeaders?: Headers,
): Promise<OrgActorContext> {
  const actor = await requireOrgContext(requestHeaders);
  assertPermission(actor.role, permission);
  return actor;
}
