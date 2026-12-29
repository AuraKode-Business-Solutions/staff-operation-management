/**
 * Organization invitations service (Phase 2).
 *
 * Raw opaque invite tokens are returned ONCE upon creation and never stored.
 * Only SHA-256 hashes are persisted in `organization_invites`.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { OrganizationRole, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import {
  withInviteTokenContext,
  withTenantContext,
} from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  canAssignRole,
  type ActorScope,
} from "../auth/permissions";

const ROLES = [
  "OWNER",
  "ADMIN",
  "MANAGER",
  "HR_PAYROLL",
  "FINANCE",
  "EMPLOYEE",
  "FIELD_REP",
] as const;

export const createInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ROLES),
  workplaceId: z.string().uuid().optional().nullable(),
  employeeId: z.string().uuid().optional().nullable(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export async function createInvite(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createInviteSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "invite:manage");
  const data = createInviteSchema.parse(input);

  if (!canAssignRole(actor.role, data.role as OrganizationRole)) {
    throw new AppError(
      "FORBIDDEN",
      `Your role (${actor.role}) cannot invite role ${data.role}.`,
    );
  }

  if (data.role === "MANAGER" && !data.workplaceId) {
    // Encourage explicit branch scoping for managers when branchId provided; allow org-wide only for OWNER.
    if (actor.role !== "OWNER") {
      throw new AppError(
        "VALIDATION_ERROR",
        "Branch-scoped managers require a workplaceId.",
      );
    }
  }

  const rawToken = randomBytes(24).toString("base64url");
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + data.expiresInDays * 86_400_000);

  const invite = await withTenantContext(prisma, actor.organizationId, async (tx) => {
    if (data.workplaceId) {
      const wp = await tx.workplace.findFirst({
        where: { id: data.workplaceId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!wp) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Selected branch does not exist in this organization.",
        );
      }
    }

    if (data.employeeId) {
      const emp = await tx.employee.findFirst({
        where: { id: data.employeeId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!emp) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Selected employee profile does not exist in this organization.",
        );
      }
    }

    const created = await tx.organizationInvite.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        email: data.email,
        role: data.role as OrganizationRole,
        workplaceId: data.workplaceId ?? null,
        employeeId: data.employeeId ?? null,
        tokenHash,
        status: "PENDING",
        invitedByUserId: actor.userId,
        expiresAt,
      },
      include: {
        workplace: { select: { id: true, code: true, name: true } },
        employee: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "invite.created",
      entityType: "invite",
      entityId: created.id,
      metadata: {
        role: created.role,
        workplaceId: created.workplaceId,
        employeeId: created.employeeId,
        expiresAt: created.expiresAt.toISOString(),
      },
      correlationId,
    });

    return created;
  });

  return {
    invite: {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      workplace: invite.workplace,
      employee: invite.employee,
      expiresAt: invite.expiresAt,
      createdAt: invite.createdAt,
    },
    /** Returned once — caller should share via invite link / out-of-band channel. */
    token: rawToken,
    acceptPath: `/invites/accept?token=${encodeURIComponent(rawToken)}`,
  };
}

export async function listInvitesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "invite:manage");
  return withTenantContext(prisma, actor.organizationId, (tx) =>
    tx.organizationInvite.findMany({
      where: { organizationId: actor.organizationId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        acceptedAt: true,
        createdAt: true,
        workplace: { select: { id: true, code: true, name: true } },
        employee: { select: { id: true, employeeCode: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  );
}

export async function revokeInvite(
  prisma: PrismaClient,
  actor: ActorScope,
  inviteId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "invite:manage");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.organizationInvite.findUnique({
      where: { id: inviteId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Invitation not found.");
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        "CONFLICT",
        `Cannot revoke invite in status ${existing.status}.`,
      );
    }

    const updated = await tx.organizationInvite.update({
      where: { id: inviteId },
      data: { status: "REVOKED" },
      select: { id: true, email: true, role: true, status: true },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "invite.revoked",
      entityType: "invite",
      entityId: updated.id,
      metadata: { role: updated.role },
      correlationId,
    });

    return updated;
  });
}

export async function acceptInviteByToken(
  prisma: PrismaClient,
  params: {
    rawToken: string;
    userId: string;
    userEmail: string;
    sessionId: string;
  },
  correlationId?: string,
) {
  const tokenHash = hashInviteToken(params.rawToken.trim());

  // Step 1: Resolve ONLY the invite matching the exact secret token hash.
  const lookup = await withInviteTokenContext(prisma, tokenHash, (tx) =>
    tx.organizationInvite.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        organizationId: true,
        email: true,
        role: true,
        workplaceId: true,
        employeeId: true,
        status: true,
        expiresAt: true,
      },
    }),
  );

  if (!lookup) {
    throw new AppError("NOT_FOUND", "Invitation not found or invalid.");
  }
  if (lookup.status !== "PENDING") {
    throw new AppError(
      "CONFLICT",
      `This invitation is already ${lookup.status.toLowerCase()}.`,
    );
  }
  if (lookup.expiresAt.getTime() < Date.now()) {
    throw new AppError("CONFLICT", "This invitation has expired.");
  }
  if (lookup.email.toLowerCase() !== params.userEmail.toLowerCase()) {
    throw new AppError(
      "FORBIDDEN",
      "Sign in with the email address that received this invitation.",
    );
  }

  // Step 2: Accept atomically inside the target organization's RLS context.
  return withTenantContext(prisma, lookup.organizationId, async (tx) => {
    const invite = await tx.organizationInvite.findUnique({
      where: { id: lookup.id },
    });
    if (!invite || invite.status !== "PENDING") {
      throw new AppError("CONFLICT", "Invitation is no longer pending.");
    }

    const membership = await tx.organizationMembership.upsert({
      where: {
        organizationId_userId: {
          organizationId: invite.organizationId,
          userId: params.userId,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: invite.organizationId,
        userId: params.userId,
        role: invite.role,
        workplaceId: invite.workplaceId,
        status: "ACTIVE",
      },
      update: {
        role: invite.role,
        workplaceId: invite.workplaceId,
        status: "ACTIVE",
      },
    });

    if (invite.employeeId) {
      await tx.employee.update({
        where: { id: invite.employeeId },
        data: { userId: params.userId },
      });
    } else {
      // Auto-link an existing unlinked employee profile in this org matching the invited email.
      const unlinked = await tx.employee.findFirst({
        where: {
          organizationId: invite.organizationId,
          email: invite.email.toLowerCase(),
          userId: null,
        },
        select: { id: true },
      });
      if (unlinked) {
        await tx.employee.update({
          where: { id: unlinked.id },
          data: { userId: params.userId },
        });
      }
    }

    await tx.organizationInvite.update({
      where: { id: invite.id },
      data: {
        status: "ACCEPTED",
        acceptedByUserId: params.userId,
        acceptedAt: new Date(),
      },
    });

    await tx.authSession.update({
      where: { id: params.sessionId },
      data: { activeOrganizationId: invite.organizationId },
    });

    await recordAuditEventTx(tx, {
      organizationId: invite.organizationId,
      actorType: "USER",
      actorId: params.userId,
      action: "invite.accepted",
      entityType: "invite",
      entityId: invite.id,
      metadata: {
        membershipId: membership.id,
        role: membership.role,
        workplaceId: membership.workplaceId,
        employeeId: invite.employeeId,
      },
      correlationId,
    });

    const org = await tx.organization.findUnique({
      where: { id: invite.organizationId },
      select: { id: true, slug: true, name: true },
    });

    return {
      organization: org,
      membership: {
        id: membership.id,
        role: membership.role,
        workplaceId: membership.workplaceId,
      },
    };
  });
}
