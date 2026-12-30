/**
 * Phase 8 Kiosk domain service:
 *   - Admin device registration, one-time pairing codes, revocation (branch-scoped)
 *   - Employee scrypt PIN & SHA-256 badge credential setup
 *   - Bootstrap token lookup via hash-matched RLS routing table (`device_secret_routes`)
 *   - Online kiosk punch (PIN or badge, rate-limit lockout, branch scope, idempotent)
 *   - Offline batch sync (preserves capturedAtUtc & receivedAtUtc, handles revoked
 *     devices, credential mismatch, and conflicting online events as NEEDS_REVIEW)
 */

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import { recalculateDailyRecordTx } from "../attendance/hours-service";
import { assertPermission, type ActorScope } from "../auth/permissions";
import { requireCapability } from "../organizations/capabilities";
import { resolvePublishedShiftForAttendance } from "../rosters/service";
import { utcToLocalIsoDate } from "../rosters/time";
import {
  detectOfflinePunchConflict,
  generateOpaqueToken,
  generatePairingCode,
  hashBadgeCode,
  hashEmployeePin,
  KIOSK_LOCKOUT_MINUTES,
  KIOSK_MAX_FAILED_ATTEMPTS,
  maskBadgeLast4,
  normalizePairingCode,
  sha256Hex,
  verifyEmployeePin,
} from "./crypto";

export const createKioskDeviceSchema = z.object({
  workplaceId: z.string().uuid(),
  deviceCode: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((v) => v.toUpperCase().replace(/[^A-Z0-9_-]/g, "")),
  label: z.string().trim().min(2).max(80),
});

export const revokeKioskDeviceSchema = z.object({
  reason: z.string().trim().min(2).max(240),
});

export const setEmployeeCredentialSchema = z.object({
  employeeId: z.string().uuid(),
  pin: z
    .string()
    .trim()
    .regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits.")
    .optional(),
  badgeCode: z.string().trim().min(4).max(64).optional(),
  isActive: z.boolean().optional(),
});

export const pairKioskSchema = z.object({
  pairingCode: z.string().trim().min(4).max(24),
});

export const kioskPunchSchema = z.object({
  clientEventId: z.string().trim().min(6).max(120),
  direction: z.enum(["CLOCK_IN", "CLOCK_OUT"]),
  credentialType: z.enum(["PIN", "BADGE"]),
  employeeCode: z.string().trim().min(1).max(40).optional(),
  secret: z.string().trim().min(4).max(64),
  capturedAtUtc: z.string().datetime({ offset: true }).optional(),
});

export const offlineSyncBatchSchema = z.object({
  events: z.array(kioskPunchSchema.extend({
    capturedAtUtc: z.string().datetime({ offset: true }),
  })).min(1).max(100),
});

async function lookupSecretRoute(
  prisma: PrismaClient,
  secretHash: string,
  expectedPurpose: "PAIR_CODE" | "DEVICE_TOKEN" | "POS_API_KEY",
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.device_secret_hash', ${secretHash}, true)`;
    const route = await tx.deviceSecretRoute.findUnique({
      where: { secretHash },
    });
    if (!route || route.purpose !== expectedPurpose) return null;
    if (route.expiresAt && route.expiresAt.getTime() < Date.now()) return null;
    return route;
  });
}

export async function listKioskDevicesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "kiosk:manage");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const where: Prisma.DeviceRegistrationWhereInput = {
      organizationId: actor.organizationId,
      ...(actor.role === "MANAGER" && actor.workplaceId
        ? { workplaceId: actor.workplaceId }
        : actor.role === "MANAGER"
          ? { id: "00000000-0000-0000-0000-000000000000" }
          : {}),
    };
    const [devices, credentials] = await Promise.all([
      tx.deviceRegistration.findMany({
        where,
        include: {
          workplace: { select: { id: true, code: true, name: true } },
          revokedBy: { select: { displayName: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      tx.employeeCredential.findMany({
        where: { organizationId: actor.organizationId },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              primaryWorkplaceId: true,
            },
          },
        },
      }),
    ]);

    const visibleCreds =
      actor.role === "MANAGER"
        ? credentials.filter((c) => c.employee.primaryWorkplaceId === actor.workplaceId)
        : credentials;

    return {
      devices,
      credentials: visibleCreds.map((c) => ({
        id: c.id,
        employeeId: c.employeeId,
        employeeCode: c.employee.employeeCode,
        employeeName: c.employee.fullName,
        hasPin: Boolean(c.pinHash),
        badgeLast4: c.badgeLast4,
        failedAttempts: c.failedAttempts,
        lockedUntil: c.lockedUntil?.toISOString() ?? null,
        isActive: c.isActive,
      })),
    };
  });
}

export async function createKioskDevice(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createKioskDeviceSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "kiosk:manage");
  await requireCapability(
    prisma,
    actor.organizationId,
    "kiosk",
    "register a kiosk device",
  );
  const data = createKioskDeviceSchema.parse(input);
  if (actor.role === "MANAGER" && actor.workplaceId !== data.workplaceId) {
    throw new AppError(
      "FORBIDDEN",
      "Branch managers can only pair kiosks to their assigned branch.",
    );
  }

  const pairingCode = generatePairingCode();
  const pairingCodeHash = sha256Hex(`pair:${normalizePairingCode(pairingCode)}`);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const wp = await tx.workplace.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: data.workplaceId,
        },
      },
      select: { id: true, name: true },
    });
    if (!wp) throw new AppError("NOT_FOUND", "Branch not found.");

    const existing = await tx.deviceRegistration.findUnique({
      where: {
        organizationId_deviceCode: {
          organizationId: actor.organizationId,
          deviceCode: data.deviceCode,
        },
      },
    });
    if (existing) {
      throw new AppError(
        "CONFLICT",
        `A kiosk with code "${data.deviceCode}" already exists.`,
      );
    }

    const device = await tx.deviceRegistration.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: wp.id,
        deviceCode: data.deviceCode,
        label: data.label,
        type: "KIOSK",
        status: "DISCONNECTED",
        pairingCodeHash,
        pairingExpiresAt: expiresAt,
      },
    });

    await tx.deviceSecretRoute.create({
      data: {
        id: randomUUID(),
        secretHash: pairingCodeHash,
        purpose: "PAIR_CODE",
        organizationId: actor.organizationId,
        targetId: device.id,
        expiresAt,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "kiosk.device_created",
      entityType: "device_registration",
      entityId: device.id,
      metadata: { deviceCode: device.deviceCode, workplaceId: wp.id },
      correlationId,
    });

    return {
      device,
      pairingCode, // Returned once to the admin for pairing!
      pairingExpiresAt: expiresAt.toISOString(),
    };
  });
}

export async function issueNewPairingCode(
  prisma: PrismaClient,
  actor: ActorScope,
  deviceId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "kiosk:manage");
  await requireCapability(
    prisma,
    actor.organizationId,
    "kiosk",
    "generate a kiosk pairing code",
  );
  const pairingCode = generatePairingCode();
  const pairingCodeHash = sha256Hex(`pair:${normalizePairingCode(pairingCode)}`);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const dev = await tx.deviceRegistration.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: deviceId },
      },
    });
    if (!dev) throw new AppError("NOT_FOUND", "Kiosk device not found.");
    if (actor.role === "MANAGER" && dev.workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only manage kiosks assigned to your branch.",
      );
    }

    await tx.deviceSecretRoute.deleteMany({
      where: {
        organizationId: actor.organizationId,
        targetId: dev.id,
        purpose: "PAIR_CODE",
      },
    });

    const updated = await tx.deviceRegistration.update({
      where: { id: dev.id },
      data: {
        status: "DISCONNECTED",
        pairingCodeHash,
        pairingExpiresAt: expiresAt,
        revokedAt: null,
        revokedByUserId: null,
        revokedReason: null,
      },
    });

    await tx.deviceSecretRoute.create({
      data: {
        id: randomUUID(),
        secretHash: pairingCodeHash,
        purpose: "PAIR_CODE",
        organizationId: actor.organizationId,
        targetId: dev.id,
        expiresAt,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "kiosk.pairing_code_reissued",
      entityType: "device_registration",
      entityId: dev.id,
      metadata: { deviceCode: dev.deviceCode },
      correlationId,
    });

    return {
      device: updated,
      pairingCode,
      pairingExpiresAt: expiresAt.toISOString(),
    };
  });
}

export async function revokeKioskDevice(
  prisma: PrismaClient,
  actor: ActorScope,
  deviceId: string,
  reason: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "kiosk:manage");
  const parsed = revokeKioskDeviceSchema.parse({ reason });

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const dev = await tx.deviceRegistration.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: deviceId },
      },
    });
    if (!dev) throw new AppError("NOT_FOUND", "Kiosk device not found.");
    if (actor.role === "MANAGER" && dev.workplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        "You can only revoke kiosks assigned to your branch.",
      );
    }

    // Remove active pairing codes, KEEP DEVICE_TOKEN route so offline syncs from
    // this revoked device can still be identified and flagged as NEEDS_REVIEW!
    await tx.deviceSecretRoute.deleteMany({
      where: {
        organizationId: actor.organizationId,
        targetId: dev.id,
        purpose: "PAIR_CODE",
      },
    });

    const updated = await tx.deviceRegistration.update({
      where: { id: dev.id },
      data: {
        status: "REVOKED",
        pairingCodeHash: null,
        pairingExpiresAt: null,
        revokedAt: new Date(),
        revokedByUserId: actor.userId,
        revokedReason: parsed.reason,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "kiosk.device_revoked",
      entityType: "device_registration",
      entityId: dev.id,
      metadata: { deviceCode: dev.deviceCode, reason: parsed.reason },
      correlationId,
    });

    return updated;
  });
}

export async function setEmployeeKioskCredential(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof setEmployeeCredentialSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "kiosk:manage");
  await requireCapability(
    prisma,
    actor.organizationId,
    "kiosk",
    "update kiosk PIN or badge",
  );
  const data = setEmployeeCredentialSchema.parse(input);
  if (!data.pin && !data.badgeCode && data.isActive === undefined) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Provide a PIN, a badge code, or an active status update.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const emp = await tx.employee.findUnique({
      where: {
        organizationId_id: {
          organizationId: actor.organizationId,
          id: data.employeeId,
        },
      },
      select: { id: true, fullName: true, primaryWorkplaceId: true },
    });
    if (!emp) throw new AppError("NOT_FOUND", "Employee not found.");
    if (
      actor.role === "MANAGER" &&
      emp.primaryWorkplaceId !== actor.workplaceId
    ) {
      throw new AppError(
        "FORBIDDEN",
        "You can only manage credentials for staff in your assigned branch.",
      );
    }

    const pinHash = data.pin ? hashEmployeePin(data.pin) : undefined;
    const badgeCodeHash = data.badgeCode
      ? hashBadgeCode(data.badgeCode)
      : undefined;
    const badgeLast4 = data.badgeCode ? maskBadgeLast4(data.badgeCode) : undefined;

    if (badgeCodeHash) {
      const clash = await tx.employeeCredential.findFirst({
        where: {
          organizationId: actor.organizationId,
          badgeCodeHash,
          employeeId: { not: emp.id },
        },
      });
      if (clash) {
        throw new AppError(
          "CONFLICT",
          "That badge code is already assigned to another team member.",
        );
      }
    }

    const saved = await tx.employeeCredential.upsert({
      where: {
        organizationId_employeeId: {
          organizationId: actor.organizationId,
          employeeId: emp.id,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: emp.id,
        pinHash: pinHash ?? null,
        badgeCodeHash: badgeCodeHash ?? null,
        badgeLast4: badgeLast4 ?? null,
        isActive: data.isActive ?? true,
        failedAttempts: 0,
        lockedUntil: null,
      },
      update: {
        ...(pinHash !== undefined ? { pinHash, failedAttempts: 0, lockedUntil: null } : {}),
        ...(badgeCodeHash !== undefined ? { badgeCodeHash, badgeLast4 } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "kiosk.credential_updated",
      entityType: "employee",
      entityId: emp.id,
      metadata: {
        updatedPin: Boolean(pinHash),
        updatedBadge: Boolean(badgeCodeHash),
        badgeLast4: saved.badgeLast4,
      },
      correlationId,
    });

    return {
      id: saved.id,
      employeeId: emp.id,
      hasPin: Boolean(saved.pinHash),
      badgeLast4: saved.badgeLast4,
      isActive: saved.isActive,
    };
  });
}

/**
 * Exchanges a one-time pairing code for a persistent device bearer token.
 */
export async function pairKioskDevice(
  prisma: PrismaClient,
  input: z.infer<typeof pairKioskSchema>,
  correlationId?: string,
) {
  const { pairingCode } = pairKioskSchema.parse(input);
  const codeHash = sha256Hex(`pair:${normalizePairingCode(pairingCode)}`);
  const route = await lookupSecretRoute(prisma, codeHash, "PAIR_CODE");
  if (!route) {
    throw new AppError(
      "UNAUTHORIZED",
      "Invalid or expired pairing code. Ask your manager for a new code.",
    );
  }

  await requireCapability(
    prisma,
    route.organizationId,
    "kiosk",
    "pair a shared kiosk",
  );

  const deviceToken = generateOpaqueToken("ksk");
  const tokenHash = sha256Hex(`dev:${deviceToken}`);

  return withTenantContext(prisma, route.organizationId, async (tx) => {
    const dev = await tx.deviceRegistration.findUnique({
      where: {
        organizationId_id: {
          organizationId: route.organizationId,
          id: route.targetId,
        },
      },
      include: {
        organization: { select: { name: true, timezone: true } },
        workplace: { select: { id: true, code: true, name: true, timezone: true } },
      },
    });
    if (!dev || dev.status === "REVOKED") {
      throw new AppError(
        "FORBIDDEN",
        "This kiosk has been revoked. Generate a new pairing code in Kiosk settings.",
      );
    }

    // Consume one-time pairing code and replace any old device token route
    await tx.deviceSecretRoute.deleteMany({
      where: { organizationId: route.organizationId, targetId: dev.id },
    });
    await tx.deviceSecretRoute.create({
      data: {
        id: randomUUID(),
        secretHash: tokenHash,
        purpose: "DEVICE_TOKEN",
        organizationId: route.organizationId,
        targetId: dev.id,
        expiresAt: null,
      },
    });

    const now = new Date();
    await tx.deviceRegistration.update({
      where: { id: dev.id },
      data: {
        status: "CONNECTED",
        pairingCodeHash: null,
        pairingExpiresAt: null,
        pairingTokenHash: tokenHash,
        pairedAt: now,
        lastHeartbeatAt: now,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: route.organizationId,
      actorType: "DEVICE",
      actorId: dev.id,
      action: "kiosk.device_paired",
      entityType: "device_registration",
      entityId: dev.id,
      metadata: { deviceCode: dev.deviceCode, workplaceId: dev.workplaceId },
      correlationId,
    });

    return {
      deviceToken,
      device: {
        id: dev.id,
        deviceCode: dev.deviceCode,
        label: dev.label,
        organizationName: dev.organization.name,
        workplaceId: dev.workplace.id,
        workplaceName: dev.workplace.name,
        timezone: dev.workplace.timezone,
      },
    };
  });
}

async function resolveDeviceByToken(prisma: PrismaClient, rawToken: string) {
  const tokenHash = sha256Hex(`dev:${rawToken.trim()}`);
  const route = await lookupSecretRoute(prisma, tokenHash, "DEVICE_TOKEN");
  if (!route) {
    throw new AppError("UNAUTHORIZED", "Unrecognized kiosk device token.");
  }
  const device = await withTenantContext(prisma, route.organizationId, (tx) =>
    tx.deviceRegistration.findUnique({
      where: {
        organizationId_id: {
          organizationId: route.organizationId,
          id: route.targetId,
        },
      },
      include: {
        workplace: { select: { id: true, name: true, timezone: true } },
      },
    }),
  );
  if (!device) {
    throw new AppError("UNAUTHORIZED", "Kiosk registration not found.");
  }
  return device;
}

/**
 * Shared atomic kiosk/POS punch writer used by online kiosk, offline sync, and POS adapter.
 */
export async function recordDeviceAttendancePunchTx(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    workplaceId: string;
    workplaceName: string;
    timezone: string;
    employeeId: string;
    deviceId: string | null;
    clientEventId: string;
    direction: "CLOCK_IN" | "CLOCK_OUT";
    capturedAtUtc: Date;
    receivedAtUtc: Date;
    sourceChannel: "KIOSK" | "KIOSK_OFFLINE" | "POS_ADAPTER";
    externalRef?: string | null;
    forceNeedsReviewReason?: string | null;
    correlationId?: string;
  },
) {
  // Serialize concurrent punches for this exact employee (so Alice & Bob at the
  // same kiosk never block each other, while double taps serialize cleanly!).
  const lockKey = `att:${params.organizationId}:${params.employeeId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

  // Idempotency check
  const existing = await tx.attendancePunchEvent.findUnique({
    where: {
      organizationId_employeeId_clientEventId: {
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        clientEventId: params.clientEventId,
      },
    },
  });
  if (existing) {
    return {
      deduplicated: true,
      event: existing,
      syncStatus:
        existing.punchStatus === "NEEDS_REVIEW"
          ? ("NEEDS_REVIEW" as const)
          : ("SYNCED" as const),
      reason: existing.decisionReason,
    };
  }

  // Resolve active published shift & policy snapshot for capture time
  const localDateForShift = utcToLocalIsoDate(params.capturedAtUtc, params.timezone);
  const shiftCtx = await resolvePublishedShiftForAttendance(
    prisma,
    {
      userId: params.deviceId ?? params.employeeId,
      organizationId: params.organizationId,
      role: "OWNER",
      workplaceId: null,
    },
    {
      employeeId: params.employeeId,
      date: localDateForShift,
      timestampUtc: params.capturedAtUtc.toISOString(),
    },
  ).catch(() => null);

  const workDateIso = shiftCtx?.workDate ?? localDateForShift;
  const workDate = new Date(`${workDateIso}T00:00:00.000Z`);
  const matchedShiftRevId = shiftCtx?.assignmentRevision?.id ?? null;
  const matchedPolicyVersionId =
    shiftCtx?.assignmentRevision?.policyVersionId ?? null;
  const matchedWorkplaceIdForShift = shiftCtx?.workplace?.id ?? params.workplaceId;
  const matchedPolicySnapshot = (shiftCtx?.resolvedPolicy?.resolved ??
    {}) as Prisma.InputJsonValue;

  const openSession = await tx.attendanceSession.findFirst({
    where: {
      organizationId: params.organizationId,
      employeeId: params.employeeId,
      status: "OPEN",
    },
    orderBy: { clockInAt: "desc" },
  });

  let reviewReason = params.forceNeedsReviewReason ?? null;

  // Check offline/delayed conflict against existing online activity
  if (!reviewReason && params.sourceChannel !== "KIOSK") {
    const lastPunch = await tx.attendancePunchEvent.findFirst({
      where: {
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        punchStatus: "RECORDED",
      },
      orderBy: { punchedAt: "desc" },
    });
    const conflict = detectOfflinePunchConflict({
      direction: params.direction,
      capturedAtUtc: params.capturedAtUtc,
      openSessionClockInAt: openSession?.clockInAt ?? null,
      lastClosedPunchAt: lastPunch?.punchedAt ?? null,
      lastClosedDirection: lastPunch?.direction ?? null,
    });
    if (conflict.conflict) {
      reviewReason = conflict.reason;
    }
  }

  const isNeedsReview = Boolean(reviewReason);
  const eventId = randomUUID();
  let sessionId: string | null = openSession?.id ?? null;

  if (!isNeedsReview) {
    if (params.direction === "CLOCK_IN") {
      if (openSession) {
        // Online double-clock-in conflicts cleanly as NEEDS_REVIEW
        reviewReason = `Already clocked in since ${openSession.clockInAt?.toISOString() ?? "earlier"}. Saved for manager review.`;
      } else {
        sessionId = randomUUID();
        await tx.attendanceSession.create({
          data: {
            id: sessionId,
            organizationId: params.organizationId,
            employeeId: params.employeeId,
            workplaceId: params.workplaceId,
            workDate,
            timezone: params.timezone,
            shiftAssignmentRevisionId: matchedShiftRevId,
            policyVersionId: matchedPolicyVersionId,
            policySnapshot: matchedPolicySnapshot,
            status: "OPEN",
            clockInEventId: eventId,
            clockInAt: params.capturedAtUtc,
            isUnscheduled: !matchedShiftRevId,
          },
        });
      }
    } else if (params.direction === "CLOCK_OUT") {
      if (!openSession) {
        reviewReason =
          "No open clock-in session found for this clock-out. Saved for manager review.";
      } else {
        sessionId = openSession.id;
        await tx.attendanceSession.update({
          where: { id: openSession.id },
          data: {
            status: "CLOSED",
            clockOutEventId: eventId,
            clockOutAt: params.capturedAtUtc,
          },
        });
      }
    }
  }

  const finalNeedsReview = Boolean(reviewReason);
  const decisionReason = finalNeedsReview
    ? reviewReason!
    : params.sourceChannel === "POS_ADAPTER"
      ? `Synced from POS register at ${params.workplaceName}.`
      : params.sourceChannel === "KIOSK_OFFLINE"
        ? `Offline kiosk punch synced and recorded for ${params.workplaceName}.`
        : `Recorded on ${params.workplaceName} kiosk.`;

  const created = await tx.attendancePunchEvent.create({
    data: {
      id: eventId,
      organizationId: params.organizationId,
      sessionId: finalNeedsReview ? (openSession?.id ?? null) : sessionId,
      employeeId: params.employeeId,
      clientEventId: params.clientEventId,
      direction: params.direction,
      method: "KIOSK",
      punchedAt: params.capturedAtUtc,
      capturedAtUtc: params.capturedAtUtc,
      receivedAtUtc: params.receivedAtUtc,
      sourceChannel: params.sourceChannel,
      externalRef: params.externalRef ?? null,
      deviceId: params.deviceId,
      workDate,
      timezone: params.timezone,
      scheduledWorkplaceId: matchedWorkplaceIdForShift,
      matchedWorkplaceId: params.workplaceId,
      shiftAssignmentRevisionId: matchedShiftRevId,
      policyVersionId: matchedPolicyVersionId,
      resolvedPolicySnapshot: matchedPolicySnapshot,
      locationStatus: "NOT_REQUESTED",
      geofenceDecision: finalNeedsReview ? "NEEDS_REVIEW" : "NOT_APPLICABLE",
      punchStatus: finalNeedsReview ? "NEEDS_REVIEW" : "RECORDED",
      decisionReason,
    },
  });

  if (finalNeedsReview) {
    await tx.attendanceReviewRequest.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        workplaceId: params.workplaceId,
        sessionId: openSession?.id ?? null,
        punchEventId: created.id,
        workDate,
        requestType:
          params.sourceChannel === "POS_ADAPTER"
            ? "POS_SYNC_REVIEW"
            : "KIOSK_OFFLINE_REVIEW",
        requestedTimeUtc: params.capturedAtUtc,
        employeeNote: decisionReason,
        status: "PENDING",
      },
    });
  } else if (sessionId) {
    await recalculateDailyRecordTx(tx, params.organizationId, sessionId);
  }

  await recordAuditEventTx(tx, {
    organizationId: params.organizationId,
    actorType: params.deviceId ? "DEVICE" : "SYSTEM",
    actorId: params.deviceId ?? "pos-adapter",
    action:
      params.sourceChannel === "POS_ADAPTER"
        ? "attendance.pos_punch"
        : params.sourceChannel === "KIOSK_OFFLINE"
          ? "attendance.kiosk_offline_sync"
          : "attendance.kiosk_punch",
    entityType: "attendance_punch_event",
    entityId: created.id,
    metadata: {
      employeeId: params.employeeId,
      direction: params.direction,
      punchStatus: created.punchStatus,
      capturedAtUtc: params.capturedAtUtc.toISOString(),
      receivedAtUtc: params.receivedAtUtc.toISOString(),
    },
    correlationId: params.correlationId,
  });

  return {
    deduplicated: false,
    event: created,
    syncStatus: finalNeedsReview ? ("NEEDS_REVIEW" as const) : ("SYNCED" as const),
    reason: decisionReason,
  };
}

/**
 * Verifies an employee's kiosk PIN or badge inside tenant context with lockout enforcement.
 */
async function authenticateKioskEmployeeTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  workplaceId: string,
  input: {
    credentialType: "PIN" | "BADGE";
    employeeCode?: string;
    secret: string;
  },
  isOfflineSync: boolean,
) {
  if (input.credentialType === "BADGE") {
    const badgeHash = hashBadgeCode(input.secret);
    const cred = await tx.employeeCredential.findFirst({
      where: { organizationId, badgeCodeHash: badgeHash, isActive: true },
      include: { employee: true },
    });
    if (!cred || cred.employee.status !== "ACTIVE") {
      return { ok: false as const, code: "UNAUTHORIZED" as const, reason: "Badge not recognized or inactive." };
    }
    if (cred.employee.primaryWorkplaceId !== workplaceId) {
      // Allow alternate authorized site if assigned
      const alt = await tx.employeeAlternateWorkplace.findFirst({
        where: {
          organizationId,
          employeeId: cred.employeeId,
          workplaceId,
          isActive: true,
        },
      });
      if (!alt) {
        return {
          ok: false as const,
          code: "FORBIDDEN" as const,
          reason: "This badge is not authorized for this branch kiosk.",
        };
      }
    }
    return { ok: true as const, employee: cred.employee };
  }

  // PIN verification requires employeeCode
  if (!input.employeeCode) {
    return {
      ok: false as const,
      code: "VALIDATION_ERROR" as const,
      reason: "Enter your employee ID (e.g. BL-001) along with your PIN.",
    };
  }
  const emp = await tx.employee.findUnique({
    where: {
      organizationId_employeeCode: {
        organizationId,
        employeeCode: input.employeeCode.toUpperCase(),
      },
    },
    include: { kioskCredential: true },
  });
  if (!emp || emp.status !== "ACTIVE") {
    return {
      ok: false as const,
      code: "UNAUTHORIZED" as const,
      reason: "Employee ID or PIN is incorrect.",
    };
  }
  if (emp.primaryWorkplaceId !== workplaceId) {
    const alt = await tx.employeeAlternateWorkplace.findFirst({
      where: {
        organizationId,
        employeeId: emp.id,
        workplaceId,
        isActive: true,
      },
    });
    if (!alt) {
      return {
        ok: false as const,
        code: "FORBIDDEN" as const,
        reason: "Your profile is not authorized to punch at this branch kiosk.",
      };
    }
  }
  const cred = emp.kioskCredential;
  if (!cred || !cred.isActive || !cred.pinHash) {
    return {
      ok: false as const,
      code: "UNAUTHORIZED" as const,
      reason: "No kiosk PIN is set for this profile. Ask your manager.",
    };
  }

  if (!isOfflineSync && cred.lockedUntil && cred.lockedUntil.getTime() > Date.now()) {
    const mins = Math.max(
      1,
      Math.ceil((cred.lockedUntil.getTime() - Date.now()) / 60_000),
    );
    return {
      ok: false as const,
      code: "RATE_LIMITED" as const,
      reason: `Too many wrong PIN attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`,
    };
  }

  const valid = verifyEmployeePin(input.secret, cred.pinHash);
  if (!valid) {
    if (!isOfflineSync) {
      const nextAttempts = cred.failedAttempts + 1;
      const shouldLock = nextAttempts >= KIOSK_MAX_FAILED_ATTEMPTS;
      await tx.employeeCredential.update({
        where: { id: cred.id },
        data: {
          failedAttempts: nextAttempts,
          lockedUntil: shouldLock
            ? new Date(Date.now() + KIOSK_LOCKOUT_MINUTES * 60_000)
            : null,
        },
      });
      if (shouldLock) {
        return {
          ok: false as const,
          code: "RATE_LIMITED" as const,
          reason: `Too many wrong PIN attempts. Locked for ${KIOSK_LOCKOUT_MINUTES} minutes.`,
        };
      }
    }
    return {
      ok: false as const,
      code: "UNAUTHORIZED" as const,
      reason: "Employee ID or PIN is incorrect.",
      employee: emp,
    };
  }

  if (cred.failedAttempts > 0 || cred.lockedUntil) {
    await tx.employeeCredential.update({
      where: { id: cred.id },
      data: { failedAttempts: 0, lockedUntil: null },
    });
  }
  return { ok: true as const, employee: emp };
}

export async function submitOnlineKioskPunch(
  prisma: PrismaClient,
  deviceToken: string,
  input: z.infer<typeof kioskPunchSchema>,
  correlationId?: string,
) {
  const data = kioskPunchSchema.parse(input);
  const device = await resolveDeviceByToken(prisma, deviceToken);

  if (device.status === "REVOKED") {
    throw new AppError(
      "FORBIDDEN",
      "This kiosk has been revoked. Contact your manager to re-pair it.",
    );
  }
  await requireCapability(
    prisma,
    device.organizationId,
    "kiosk",
    "record a kiosk punch",
  );

  const now = new Date();
  const capturedAtUtc = data.capturedAtUtc ? new Date(data.capturedAtUtc) : now;

  // IMPORTANT: Do NOT wrap credential failure inside a throwing transaction so
  // failed-attempt counter & lockout persist in PostgreSQL!
  const authOutcome = await withTenantContext(
    prisma,
    device.organizationId,
    async (tx) =>
      authenticateKioskEmployeeTx(
        tx,
        device.organizationId,
        device.workplaceId,
        {
          credentialType: data.credentialType,
          employeeCode: data.employeeCode,
          secret: data.secret,
        },
        false,
      ),
  );

  if (!authOutcome.ok) {
    const appCode =
      authOutcome.code === "RATE_LIMITED"
        ? "VALIDATION_ERROR"
        : authOutcome.code;
    throw new AppError(appCode, authOutcome.reason, {
      reasonCode: authOutcome.code,
    });
  }

  const result = await withTenantContext(prisma, device.organizationId, async (tx) => {
    await tx.deviceRegistration.update({
      where: { id: device.id },
      data: { status: "CONNECTED", lastHeartbeatAt: now },
    });
    return recordDeviceAttendancePunchTx(prisma, tx, {
      organizationId: device.organizationId,
      workplaceId: device.workplaceId,
      workplaceName: device.workplace.name,
      timezone: device.workplace.timezone,
      employeeId: authOutcome.employee.id,
      deviceId: device.id,
      clientEventId: data.clientEventId,
      direction: data.direction,
      capturedAtUtc,
      receivedAtUtc: now,
      sourceChannel: "KIOSK",
      correlationId,
    });
  });

  return {
    deduplicated: result.deduplicated,
    punchStatus: result.event.punchStatus,
    syncStatus: result.syncStatus,
    employeeDisplayName: authOutcome.employee.fullName,
    direction: result.event.direction,
    capturedAtUtc: (result.event.capturedAtUtc ?? capturedAtUtc).toISOString(),
    receivedAtUtc: (result.event.receivedAtUtc ?? now).toISOString(),
    reason: result.reason,
    autoResetSeconds: 4,
  };
}

/**
 * Syncs an IndexedDB offline queue batch from a paired (or recently revoked) kiosk.
 * Every queued event gets an explicit status: SYNCED | NEEDS_REVIEW | REJECTED.
 */
export async function syncOfflineKioskBatch(
  prisma: PrismaClient,
  deviceToken: string,
  input: z.infer<typeof offlineSyncBatchSchema>,
  correlationId?: string,
) {
  const data = offlineSyncBatchSchema.parse(input);
  const device = await resolveDeviceByToken(prisma, deviceToken);
  const now = new Date();
  const isRevoked = device.status === "REVOKED";

  const results = [];
  for (const item of data.events) {
    const capturedAtUtc = new Date(item.capturedAtUtc);

    const outcome = await withTenantContext(
      prisma,
      device.organizationId,
      async (tx) => {
        const authRes = await authenticateKioskEmployeeTx(
          tx,
          device.organizationId,
          device.workplaceId,
          {
            credentialType: item.credentialType,
            employeeCode: item.employeeCode,
            secret: item.secret,
          },
          true,
        );

        if (!authRes.ok) {
          // If employeeCode matched an employee but PIN mismatched offline,
          // preserve the attempt as NEEDS_REVIEW instead of dropping it!
          if ("employee" in authRes && authRes.employee) {
            const saved = await recordDeviceAttendancePunchTx(prisma, tx, {
              organizationId: device.organizationId,
              workplaceId: device.workplaceId,
              workplaceName: device.workplace.name,
              timezone: device.workplace.timezone,
              employeeId: authRes.employee.id,
              deviceId: device.id,
              clientEventId: item.clientEventId,
              direction: item.direction,
              capturedAtUtc,
              receivedAtUtc: now,
              sourceChannel: "KIOSK_OFFLINE",
              forceNeedsReviewReason:
                "Offline PIN could not be verified on sync — saved for manager review.",
              correlationId,
            });
            return {
              clientEventId: item.clientEventId,
              status: "NEEDS_REVIEW" as const,
              reason: saved.reason,
              capturedAtUtc: capturedAtUtc.toISOString(),
              receivedAtUtc: now.toISOString(),
            };
          }

          return {
            clientEventId: item.clientEventId,
            status: "REJECTED" as const,
            reason: authRes.reason,
            capturedAtUtc: capturedAtUtc.toISOString(),
            receivedAtUtc: now.toISOString(),
          };
        }

        const saved = await recordDeviceAttendancePunchTx(prisma, tx, {
          organizationId: device.organizationId,
          workplaceId: device.workplaceId,
          workplaceName: device.workplace.name,
          timezone: device.workplace.timezone,
          employeeId: authRes.employee.id,
          deviceId: device.id,
          clientEventId: item.clientEventId,
          direction: item.direction,
          capturedAtUtc,
          receivedAtUtc: now,
          sourceChannel: "KIOSK_OFFLINE",
          forceNeedsReviewReason: isRevoked
            ? "This kiosk was revoked before the offline punch synced — saved for manager review."
            : null,
          correlationId,
        });

        return {
          clientEventId: item.clientEventId,
          status: saved.syncStatus,
          deduplicated: saved.deduplicated,
          reason: saved.reason,
          capturedAtUtc: capturedAtUtc.toISOString(),
          receivedAtUtc: now.toISOString(),
        };
      },
    );
    results.push(outcome);
  }

  return {
    deviceStatus: device.status,
    receivedAtUtc: now.toISOString(),
    results,
  };
}
