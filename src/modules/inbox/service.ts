/**
 * Unified manager inbox & per-user unread notification helpers.
 *
 * Uses the existing `public.notifications` table (already keyed per `recipientUserId`
 * with `status: UNREAD | READ` and `readAt`) so zero destructive schema changes are
 * needed while keeping read state strictly isolated per user, org, and branch.
 */

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { hasPermission, type ActorScope } from "../auth/permissions";
import { withTenantContext } from "../../server/tenant";
import {
  publishInboxChange,
  type InboxEntityType,
} from "../../server/realtime";

export const INBOX_ENTITY_TYPES: readonly InboxEntityType[] = [
  "leave_request",
  "attendance_review_request",
  "shift_swap_request",
];

/**
 * Finds authorized reviewers for a branch and inserts per-user UNREAD notifications
 * inside the caller's transaction, deduplicating by (org, user, entityType, entityId, type).
 */
export async function notifyBranchReviewersTx(
  tx: Prisma.TransactionClient,
  args: {
    organizationId: string;
    workplaceId: string;
    employeeId: string;
    excludeUserId?: string | null;
    type: string;
    title: string;
    body: string;
    entityType: InboxEntityType;
    entityId: string;
  },
): Promise<string[]> {
  const reviewers = await tx.organizationMembership.findMany({
    where: {
      organizationId: args.organizationId,
      status: "ACTIVE",
      OR: [
        { role: { in: ["OWNER", "ADMIN", "HR_PAYROLL"] } },
        { role: "MANAGER", workplaceId: args.workplaceId },
      ],
    },
    select: { userId: true },
  });

  const notifiedUserIds: string[] = [];
  const seen = new Set<string>();

  for (const r of reviewers) {
    if (args.excludeUserId && r.userId === args.excludeUserId) continue;
    if (seen.has(r.userId)) continue;
    seen.add(r.userId);

    const existing = await tx.notification.findFirst({
      where: {
        organizationId: args.organizationId,
        recipientUserId: r.userId,
        entityType: args.entityType,
        entityId: args.entityId,
        type: args.type,
      },
      select: { id: true },
    });
    if (existing) {
      notifiedUserIds.push(r.userId);
      continue;
    }

    await tx.notification.create({
      data: {
        id: randomUUID(),
        organizationId: args.organizationId,
        recipientUserId: r.userId,
        employeeId: args.employeeId,
        type: args.type,
        title: args.title,
        body: args.body,
        entityType: args.entityType,
        entityId: args.entityId,
      },
    });
    notifiedUserIds.push(r.userId);
  }

  return notifiedUserIds;
}

/**
 * Returns unread notification counts and pending actionable counts strictly scoped
 * to the actor's active organization and permitted branch(es).
 */
export async function getInboxSummaryForActor(
  prisma: PrismaClient,
  actor: ActorScope,
): Promise<{
  unreadCount: number;
  pendingCount: number;
  pendingAttendanceCount: number;
  pendingLeaveCount: number;
  unreadByEntityKey: Record<string, number>;
}> {
  const canReviewAttendance = hasPermission(actor.role, "attendance:review");
  const canReviewLeave = hasPermission(actor.role, "leave:review");

  if (!canReviewAttendance && !canReviewLeave) {
    return {
      unreadCount: 0,
      pendingCount: 0,
      pendingAttendanceCount: 0,
      pendingLeaveCount: 0,
      unreadByEntityKey: {},
    };
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const branchScope =
      actor.role === "MANAGER" ? actor.workplaceId : undefined;

    if (actor.role === "MANAGER" && !branchScope) {
      return {
        unreadCount: 0,
        pendingCount: 0,
        pendingAttendanceCount: 0,
        pendingLeaveCount: 0,
        unreadByEntityKey: {},
      };
    }

    const [attendancePending, leavePending, unreadNotifs] = await Promise.all([
      canReviewAttendance
        ? tx.attendanceReviewRequest.count({
            where: {
              organizationId: actor.organizationId,
              status: "PENDING",
              ...(branchScope ? { workplaceId: branchScope } : {}),
            },
          })
        : Promise.resolve(0),
      canReviewLeave
        ? tx.leaveRequest.count({
            where: {
              organizationId: actor.organizationId,
              status: { in: ["PENDING", "CANCEL_REQUESTED"] },
              ...(branchScope ? { workplaceId: branchScope } : {}),
            },
          })
        : Promise.resolve(0),
      tx.notification.findMany({
        where: {
          organizationId: actor.organizationId,
          recipientUserId: actor.userId,
          status: "UNREAD",
          entityType: {
            in: [
              ...(canReviewAttendance ? ["attendance_review_request"] : []),
              ...(canReviewLeave ? ["leave_request"] : []),
            ],
          },
          // Only count inbox notifications for managers/admins (never self-decision employee alerts)
          type: {
            in: [
              "LEAVE_REQUESTED",
              "LEAVE_CANCEL_REQUESTED",
              "ATTENDANCE_REVIEW_REQUESTED",
            ],
          },
        },
        select: {
          id: true,
          entityType: true,
          entityId: true,
        },
      }),
    ]);

    // Double-check branch scope on unread notifications for MANAGER role so stale
    // notifications from a previous branch assignment never leak into the badge.
    let scopedUnread = unreadNotifs;
    if (actor.role === "MANAGER" && branchScope && unreadNotifs.length > 0) {
      const leaveIds = unreadNotifs
        .filter((n) => n.entityType === "leave_request")
        .map((n) => n.entityId);
      const attIds = unreadNotifs
        .filter((n) => n.entityType === "attendance_review_request")
        .map((n) => n.entityId);

      const [allowedLeaves, allowedAtts] = await Promise.all([
        leaveIds.length > 0
          ? tx.leaveRequest.findMany({
              where: {
                organizationId: actor.organizationId,
                id: { in: leaveIds },
                workplaceId: branchScope,
              },
              select: { id: true },
            })
          : Promise.resolve([]),
        attIds.length > 0
          ? tx.attendanceReviewRequest.findMany({
              where: {
                organizationId: actor.organizationId,
                id: { in: attIds },
                workplaceId: branchScope,
              },
              select: { id: true },
            })
          : Promise.resolve([]),
      ]);

      const allowedLeaveSet = new Set(allowedLeaves.map((r) => r.id));
      const allowedAttSet = new Set(allowedAtts.map((r) => r.id));
      scopedUnread = unreadNotifs.filter((n) => {
        if (n.entityType === "leave_request") return allowedLeaveSet.has(n.entityId);
        if (n.entityType === "attendance_review_request")
          return allowedAttSet.has(n.entityId);
        return false;
      });
    }

    const unreadByEntityKey: Record<string, number> = {};
    const seenEntities = new Set<string>();
    for (const n of scopedUnread) {
      const key = `${n.entityType}:${n.entityId}`;
      unreadByEntityKey[key] = (unreadByEntityKey[key] ?? 0) + 1;
      seenEntities.add(key);
    }

    return {
      // Count distinct unread actionable items so duplicate notifications can never inflate the badge.
      unreadCount: seenEntities.size,
      pendingCount: attendancePending + leavePending,
      pendingAttendanceCount: attendancePending,
      pendingLeaveCount: leavePending,
      unreadByEntityKey,
    };
  });
}

/**
 * Marks ONLY the signed-in user's unread notifications for a specific request as READ.
 * Leaves the underlying request status (e.g. PENDING) untouched and does NOT mark it
 * as read for any other manager or owner.
 */
export async function markInboxItemReadForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  args: { entityType: InboxEntityType; entityId: string },
): Promise<{ markedCount: number }> {
  const result = await withTenantContext(prisma, actor.organizationId, async (tx) => {
    return tx.notification.updateMany({
      where: {
        organizationId: actor.organizationId,
        recipientUserId: actor.userId,
        entityType: args.entityType,
        entityId: args.entityId,
        status: "UNREAD",
        type: {
          in: [
            "LEAVE_REQUESTED",
            "LEAVE_CANCEL_REQUESTED",
            "ATTENDANCE_REVIEW_REQUESTED",
          ],
        },
      },
      data: {
        status: "READ",
        readAt: new Date(),
      },
    });
  });

  if (result.count > 0) {
    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: actor.workplaceId,
      entityType: args.entityType,
      entityId: args.entityId,
      action: "read",
      recipientUserIds: [actor.userId],
    });
  }

  return { markedCount: result.count };
}

export async function markAllInboxReadForActor(
  prisma: PrismaClient,
  actor: ActorScope,
): Promise<{ markedCount: number }> {
  const result = await withTenantContext(prisma, actor.organizationId, async (tx) => {
    return tx.notification.updateMany({
      where: {
        organizationId: actor.organizationId,
        recipientUserId: actor.userId,
        status: "UNREAD",
        type: {
          in: [
            "LEAVE_REQUESTED",
            "LEAVE_CANCEL_REQUESTED",
            "ATTENDANCE_REVIEW_REQUESTED",
          ],
        },
      },
      data: {
        status: "READ",
        readAt: new Date(),
      },
    });
  });

  if (result.count > 0) {
    publishInboxChange({
      organizationId: actor.organizationId,
      workplaceId: actor.workplaceId,
      entityType: "notification",
      entityId: actor.userId,
      action: "read",
      recipientUserIds: [actor.userId],
    });
  }

  return { markedCount: result.count };
}
