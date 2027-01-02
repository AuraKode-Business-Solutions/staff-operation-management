/**
 * Phase 11 domain service: Field territories, customer/job sites (distinct from
 * attendance branches), one-time & recurring visit assignments, reassignment,
 * cancellation, geotagged/QR check-in & check-out, offline sync with conflict
 * detection, optional attendance linkage, and scoped manager review.
 */

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  FieldEventStatus,
  FieldEventType,
  FieldVerificationMethod,
  FieldVisitStatus,
  LocationStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { evaluateGeofenceDecision } from "../attendance/geofence";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { sha256Hex } from "../kiosk/crypto";
import { requireCapability } from "../organizations/capabilities";
import { addDaysIso } from "../rosters/time";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function normalizeQrToken(raw: string): string {
  return raw.trim().toUpperCase();
}

function safeCompareHash(a: string, b: string): boolean {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ab.length !== bb.length || ab.length === 0) return false;
  return timingSafeEqual(ab, bb);
}

export function generateSiteQrToken(): { token: string; hash: string; hint: string } {
  const code = randomBytes(4).toString("hex").toUpperCase();
  const token = `QR-SITE-${code}`;
  return {
    token,
    hash: sha256Hex(normalizeQrToken(token)),
    hint: code.slice(-4),
  };
}

function assertManagerBranchScope(
  actor: ActorScope,
  recordWorkplaceId: string | null,
  actionDesc: string,
) {
  if (hasPermission(actor.role, "field:read:all")) return;
  if (hasPermission(actor.role, "field:read:branch")) {
    if (!actor.workplaceId || recordWorkplaceId !== actor.workplaceId) {
      throw new AppError(
        "FORBIDDEN",
        `You can only ${actionDesc} within your assigned branch.`,
      );
    }
    return;
  }
  throw new AppError("FORBIDDEN", `You do not have permission to ${actionDesc}.`);
}

export const createTerritorySchema = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(300).optional(),
  workplaceId: z.string().uuid().nullable().optional(),
});

export const createFieldSiteSchema = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  customerName: z.string().trim().min(2).max(120),
  territoryId: z.string().uuid().nullable().optional(),
  address: z.string().trim().max(300).optional(),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  geofenceRadiusMeters: z.number().int().min(10).max(5000).default(75),
  verificationMethod: z
    .enum(["GPS", "SITE_QR", "GPS_OR_QR", "MANUAL_REVIEW"])
    .default("GPS_OR_QR"),
  requirePhoto: z.boolean().default(false),
  requireSignOff: z.boolean().default(false),
  countsForAttendance: z.boolean().default(false),
});

export const assignVisitsSchema = z.object({
  siteId: z.string().uuid(),
  assignedEmployeeId: z.string().uuid(),
  scheduledDate: z.string().regex(ISO_DATE_RE),
  windowStartLocal: z.string().regex(HH_MM_RE).optional(),
  windowEndLocal: z.string().regex(HH_MM_RE).optional(),
  instructions: z.string().trim().max(500).optional(),
  recurrence: z.enum(["NONE", "DAILY", "WEEKLY"]).default("NONE"),
  recurrenceCount: z.number().int().min(1).max(12).default(1),
  idempotencyKey: z.string().trim().min(4).max(120),
});

export const reassignVisitSchema = z.object({
  newEmployeeId: z.string().uuid(),
  reason: z.string().trim().min(3).max(300),
});

export const cancelVisitSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const recordVisitEventSchema = z.object({
  clientEventId: z.string().trim().min(4).max(140),
  eventType: z.enum(["CHECK_IN", "CHECK_OUT"]),
  method: z.enum(["GPS", "SITE_QR", "MANUAL"]).default("GPS"),
  capturedAtUtc: z.string().datetime().optional(),
  isOfflineSync: z.boolean().default(false),
  expectedAssignmentVersion: z.number().int().min(1).optional(),
  locationStatus: z
    .enum(["CAPTURED", "PERMISSION_DENIED", "UNAVAILABLE"])
    .default("CAPTURED"),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  accuracyMeters: z.number().min(0).max(10000).nullable().optional(),
  siteQrCode: z.string().trim().max(120).optional(),
  isSimulatedLocation: z.boolean().default(false),
  photoDataUrl: z
    .string()
    .max(300_000)
    .refine(
      (s) => s.startsWith("data:image/"),
      "Photo evidence must be an image data URL.",
    )
    .optional(),
  signOffName: z.string().trim().max(120).optional(),
  signOffNote: z.string().trim().max(300).optional(),
  note: z.string().trim().max(400).optional(),
});

export const reviewVisitSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().min(2).max(400),
});

export const offlineSyncSchema = z.object({
  events: z
    .array(
      recordVisitEventSchema.extend({
        visitId: z.string().uuid(),
      }),
    )
    .min(1)
    .max(50),
});

export async function createFieldTerritory(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof createTerritorySchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot manage territories.");
  await requireCapability(prisma, actor.organizationId, "field_sales", "create a territory");
  const data = createTerritorySchema.parse(input);
  const wpId = hasPermission(actor.role, "field:read:all")
    ? (data.workplaceId ?? null)
    : actor.workplaceId;

  if (!hasPermission(actor.role, "field:read:all") && data.workplaceId && data.workplaceId !== actor.workplaceId) {
    throw new AppError("FORBIDDEN", "You can only create territories for your assigned branch.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const created = await tx.fieldTerritory.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        workplaceId: wpId,
        code: data.code.toUpperCase(),
        name: data.name,
        description: data.description ?? null,
      },
    });
    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "field.territory_created",
      entityType: "field_territory",
      entityId: created.id,
      metadata: { code: created.code, name: created.name, workplaceId: wpId },
      correlationId,
    });
    return created;
  });
}

export async function createFieldSite(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof createFieldSiteSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot manage customer sites.");
  await requireCapability(prisma, actor.organizationId, "field_sales", "create a customer site");
  const data = createFieldSiteSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    if (data.territoryId) {
      const terr = await tx.fieldTerritory.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.territoryId,
          },
        },
        select: { id: true, workplaceId: true },
      });
      if (!terr) throw new AppError("NOT_FOUND", "Territory not found.");
      assertManagerBranchScope(actor, terr.workplaceId, "add sites to this territory");
    }

    const qr =
      data.verificationMethod === "SITE_QR" ||
      data.verificationMethod === "GPS_OR_QR"
        ? generateSiteQrToken()
        : null;

    const created = await tx.fieldSite.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        territoryId: data.territoryId ?? null,
        code: data.code.toUpperCase(),
        name: data.name,
        customerName: data.customerName,
        address: data.address ?? null,
        contactName: data.contactName ?? null,
        contactPhone: data.contactPhone ?? null,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        geofenceRadiusMeters: data.geofenceRadiusMeters,
        verificationMethod: data.verificationMethod as FieldVerificationMethod,
        siteQrTokenHash: qr?.hash ?? null,
        siteQrHint: qr?.hint ?? null,
        requirePhoto: data.requirePhoto,
        requireSignOff: data.requireSignOff,
        countsForAttendance: data.countsForAttendance,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "field.site_created",
      entityType: "field_site",
      entityId: created.id,
      metadata: {
        code: created.code,
        customerName: created.customerName,
        verificationMethod: created.verificationMethod,
        countsForAttendance: created.countsForAttendance,
      },
      correlationId,
    });

    return {
      site: {
        ...created,
        siteQrTokenHash: undefined,
      },
      /** Returned ONCE at creation for printing the site QR poster. */
      siteQrToken: qr?.token ?? null,
    };
  });
}

export async function assignVisits(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.input<typeof assignVisitsSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot assign field visits.");
  await requireCapability(prisma, actor.organizationId, "field_sales", "assign a field visit");
  const data = assignVisitsSchema.parse(input);

  const count = data.recurrence === "NONE" ? 1 : data.recurrenceCount;
  const stepDays = data.recurrence === "WEEKLY" ? 7 : 1;
  const recurrenceGroupId = count > 1 ? `rec:${data.idempotencyKey}` : null;

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [site, emp] = await Promise.all([
      tx.fieldSite.findUnique({
        where: {
          organizationId_id: { organizationId: actor.organizationId, id: data.siteId },
        },
        include: { territory: { select: { id: true, workplaceId: true } } },
      }),
      tx.employee.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.assignedEmployeeId,
          },
        },
        include: { primaryWorkplace: { select: { id: true, timezone: true } } },
      }),
    ]);
    if (!site) throw new AppError("NOT_FOUND", "Customer site not found.");
    if (!emp) throw new AppError("NOT_FOUND", "Assigned staff member not found.");

    const owningWpId = site.territory?.workplaceId ?? emp.primaryWorkplaceId;
    assertManagerBranchScope(actor, owningWpId, "assign visits outside your branch");
    assertManagerBranchScope(actor, emp.primaryWorkplaceId, "assign staff from another branch");

    const createdVisits = [];
    let duplicateCount = 0;

    for (let i = 0; i < count; i += 1) {
      const dateIso = addDaysIso(data.scheduledDate, i * stepDays);
      const occKey = `${data.idempotencyKey}:${dateIso}`;
      const existing = await tx.fieldVisit.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: actor.organizationId,
            idempotencyKey: occKey,
          },
        },
      });
      if (existing) {
        duplicateCount += 1;
        createdVisits.push(existing);
        continue;
      }

      const v = await tx.fieldVisit.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          siteId: site.id,
          territoryId: site.territoryId,
          assignedEmployeeId: emp.id,
          workplaceId: owningWpId,
          scheduledDate: parseIsoDate(dateIso),
          windowStartLocal: data.windowStartLocal ?? null,
          windowEndLocal: data.windowEndLocal ?? null,
          timezone: emp.primaryWorkplace.timezone,
          instructions: data.instructions ?? null,
          status: "ASSIGNED",
          assignmentVersion: 1,
          recurrenceGroupId,
          idempotencyKey: occKey,
          createdByUserId: actor.userId,
        },
      });
      createdVisits.push(v);
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "field.visits_assigned",
      entityType: "field_visit",
      entityId: createdVisits[0]!.id,
      metadata: {
        siteId: site.id,
        assignedEmployeeId: emp.id,
        recurrence: data.recurrence,
        count: createdVisits.length,
        duplicatesSkipped: duplicateCount,
      },
      correlationId,
    });

    return {
      visits: createdVisits.map((v) => ({
        ...v,
        scheduledDate: toIsoDate(v.scheduledDate),
      })),
      duplicateCount,
    };
  });
}

export async function reassignVisit(
  prisma: PrismaClient,
  actor: ActorScope,
  visitId: string,
  input: z.input<typeof reassignVisitSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot reassign visits.");
  const data = reassignVisitSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [visit, newEmp] = await Promise.all([
      tx.fieldVisit.findUnique({
        where: {
          organizationId_id: { organizationId: actor.organizationId, id: visitId },
        },
      }),
      tx.employee.findUnique({
        where: {
          organizationId_id: {
            organizationId: actor.organizationId,
            id: data.newEmployeeId,
          },
        },
      }),
    ]);
    if (!visit) throw new AppError("NOT_FOUND", "Field visit not found.");
    if (!newEmp) throw new AppError("NOT_FOUND", "Replacement employee not found.");

    assertManagerBranchScope(actor, visit.workplaceId, "reassign this visit");
    assertManagerBranchScope(actor, newEmp.primaryWorkplaceId, "assign staff from another branch");

    if (visit.status === "COMPLETED" || visit.status === "CANCELLED") {
      throw new AppError(
        "CONFLICT",
        "Completed or cancelled visits cannot be reassigned.",
      );
    }

    const updated = await tx.fieldVisit.update({
      where: { id: visit.id },
      data: {
        assignedEmployeeId: newEmp.id,
        assignmentVersion: { increment: 1 },
        workplaceId: newEmp.primaryWorkplaceId,
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "field.visit_reassigned",
      entityType: "field_visit",
      entityId: visit.id,
      metadata: {
        previousEmployeeId: visit.assignedEmployeeId,
        newEmployeeId: newEmp.id,
        newAssignmentVersion: updated.assignmentVersion,
        reason: data.reason,
      },
      correlationId,
    });

    return {
      ...updated,
      scheduledDate: toIsoDate(updated.scheduledDate),
    };
  });
}

export async function cancelVisit(
  prisma: PrismaClient,
  actor: ActorScope,
  visitId: string,
  input: z.input<typeof cancelVisitSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot cancel visits.");
  const data = cancelVisitSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const visit = await tx.fieldVisit.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: visitId },
      },
    });
    if (!visit) throw new AppError("NOT_FOUND", "Field visit not found.");
    assertManagerBranchScope(actor, visit.workplaceId, "cancel this visit");

    if (visit.status === "COMPLETED") {
      throw new AppError("CONFLICT", "Completed visits cannot be cancelled.");
    }

    const updated = await tx.fieldVisit.update({
      where: { id: visit.id },
      data: {
        status: "CANCELLED",
        cancelReason: data.reason,
        assignmentVersion: { increment: 1 },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "field.visit_cancelled",
      entityType: "field_visit",
      entityId: visit.id,
      metadata: {
        reason: data.reason,
        newAssignmentVersion: updated.assignmentVersion,
      },
      correlationId,
    });

    return {
      ...updated,
      scheduledDate: toIsoDate(updated.scheduledDate),
    };
  });
}

async function maybeCreateLinkedAttendancePunchTx(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    employeeId: string;
    workplaceId: string;
    timezone: string;
    clientEventId: string;
    eventType: FieldEventType;
    capturedAt: Date;
    workDate: Date;
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
    distanceMeters: number | null;
    radiusMeters: number | null;
    siteName: string;
    isSimulated: boolean;
  },
): Promise<string> {
  const linkedClientId = `field:${params.clientEventId}`;
  const existing = await tx.attendancePunchEvent.findFirst({
    where: {
      organizationId: params.organizationId,
      employeeId: params.employeeId,
      clientEventId: linkedClientId,
    },
    select: { id: true },
  });
  if (existing) return existing.id;

  let sess = await tx.attendanceSession.findFirst({
    where: {
      organizationId: params.organizationId,
      employeeId: params.employeeId,
      workDate: params.workDate,
      status: "OPEN",
    },
  });

  const direction = params.eventType === "CHECK_IN" ? "CLOCK_IN" : "CLOCK_OUT";
  const punchId = randomUUID();

  if (!sess && direction === "CLOCK_IN") {
    sess = await tx.attendanceSession.create({
      data: {
        id: randomUUID(),
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        workplaceId: params.workplaceId,
        workDate: params.workDate,
        timezone: params.timezone,
        status: "OPEN",
        clockInEventId: punchId,
        clockInAt: params.capturedAt,
      },
    });
  } else if (sess && direction === "CLOCK_OUT") {
    await tx.attendanceSession.update({
      where: { id: sess.id },
      data: {
        status: "CLOSED",
        clockOutEventId: punchId,
        clockOutAt: params.capturedAt,
      },
    });
  }

  await tx.attendancePunchEvent.create({
    data: {
      id: punchId,
      organizationId: params.organizationId,
      sessionId: sess?.id ?? null,
      employeeId: params.employeeId,
      clientEventId: linkedClientId,
      direction,
      method: "GEOFENCE",
      punchedAt: params.capturedAt,
      receivedAtUtc: new Date(),
      sourceChannel: "FIELD_VISIT",
      workDate: params.workDate,
      timezone: params.timezone,
      scheduledWorkplaceId: params.workplaceId,
      matchedWorkplaceId: params.workplaceId,
      locationStatus: "CAPTURED",
      latitude: params.latitude,
      longitude: params.longitude,
      accuracyMeters: params.accuracyMeters,
      distanceMeters: params.distanceMeters,
      geofenceRadiusMeters: params.radiusMeters,
      geofenceDecision: "ACCEPTED_INSIDE",
      punchStatus: "RECORDED",
      decisionReason: `Linked from accepted customer visit at ${params.siteName}.`,
      isSimulatedLocation: params.isSimulated,
    },
  });

  return punchId;
}

export async function recordVisitEvent(
  prisma: PrismaClient,
  actor: ActorScope,
  visitId: string,
  input: z.input<typeof recordVisitEventSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:visit:self", "You cannot check in to field visits.");
  await requireCapability(prisma, actor.organizationId, "field_sales", "check in to a field visit");
  const data = recordVisitEventSchema.parse(input);
  const capturedAt = data.capturedAtUtc ? new Date(data.capturedAtUtc) : new Date();

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      select: { id: true, primaryWorkplaceId: true, fullName: true },
    });
    if (!employee) {
      throw new AppError(
        "FORBIDDEN",
        "Your account must be linked to a staff profile before checking in to visits.",
      );
    }

    // 1. Idempotency check (retry returns existing event with duplicate:true, zero side effects!)
    const existingEvent = await tx.fieldVisitEvent.findUnique({
      where: {
        organizationId_clientEventId: {
          organizationId: actor.organizationId,
          clientEventId: data.clientEventId,
        },
      },
    });
    if (existingEvent) {
      return {
        duplicate: true,
        event: existingEvent,
        verificationStatus: existingEvent.verificationStatus,
        reason: existingEvent.decisionReason,
      };
    }

    const visit = await tx.fieldVisit.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: visitId },
      },
      include: { site: true },
    });
    if (!visit) throw new AppError("NOT_FOUND", "Field visit not found.");

    // Non-offline attempts against another employee's visit are denied outright (403).
    if (!data.isOfflineSync && visit.assignedEmployeeId !== employee.id) {
      throw new AppError(
        "FORBIDDEN",
        "This visit is assigned to another team member.",
      );
    }

    let verificationStatus: FieldEventStatus = "ACCEPTED";
    let decisionReason = "";
    let conflictCode: string | null = null;
    let distanceMeters: number | null = null;
    const radiusMeters = visit.site.geofenceRadiusMeters;

    // Conflict checks for offline-synced events (reassigned or cancelled before sync!)
    if (visit.assignedEmployeeId !== employee.id) {
      verificationStatus = "NEEDS_REVIEW";
      conflictCode = "VISIT_REASSIGNED";
      decisionReason =
        "This visit was reassigned to someone else before your offline action synced. Sent to manager review.";
    } else if (visit.status === "CANCELLED") {
      verificationStatus = "NEEDS_REVIEW";
      conflictCode = "VISIT_CANCELLED";
      decisionReason =
        "This visit was cancelled before your offline action synced. Sent to manager review.";
    } else if (
      data.isOfflineSync &&
      data.expectedAssignmentVersion !== undefined &&
      data.expectedAssignmentVersion !== visit.assignmentVersion
    ) {
      verificationStatus = "NEEDS_REVIEW";
      conflictCode = "ASSIGNMENT_CHANGED";
      decisionReason =
        "This visit changed after you saved the action offline. Sent to manager review.";
    } else if (data.method === "SITE_QR") {
      if (
        visit.site.verificationMethod !== "SITE_QR" &&
        visit.site.verificationMethod !== "GPS_OR_QR"
      ) {
        verificationStatus = "REJECTED";
        decisionReason = "This customer site does not allow QR check-in.";
      } else if (!data.siteQrCode || !visit.site.siteQrTokenHash) {
        verificationStatus = "NEEDS_REVIEW";
        decisionReason = "No valid site QR code was configured or scanned. Sent for review.";
      } else if (
        safeCompareHash(
          sha256Hex(normalizeQrToken(data.siteQrCode)),
          visit.site.siteQrTokenHash,
        )
      ) {
        verificationStatus = "ACCEPTED";
        decisionReason = `Site QR code matched ${visit.site.name}.`;
      } else {
        verificationStatus = "REJECTED";
        decisionReason =
          "That QR code does not match this customer site. Check the poster on site or request review.";
      }
    } else if (data.method === "MANUAL") {
      verificationStatus = "NEEDS_REVIEW";
      decisionReason = "Manual check-in submitted without GPS or QR. Sent to manager review.";
    } else {
      // Reuse Phase 5 server-side distance & accuracy circle check!
      const evalRes = evaluateGeofenceDecision({
        locationStatus: data.locationStatus as LocationStatus,
        latitude: data.latitude,
        longitude: data.longitude,
        accuracyMeters: data.accuracyMeters,
        maxAcceptableAccuracyMeters: 75,
        candidates: [
          {
            id: visit.site.id,
            name: visit.site.name,
            code: visit.site.code,
            isPrimaryScheduled: true,
            latitude: visit.site.latitude,
            longitude: visit.site.longitude,
            geofenceRadiusMeters: radiusMeters,
          },
        ],
      });
      distanceMeters = evalRes.distanceMeters;
      if (evalRes.punchStatus === "RECORDED") {
        verificationStatus = "ACCEPTED";
      } else if (evalRes.punchStatus === "REJECTED") {
        verificationStatus = "REJECTED";
        conflictCode = "OUTSIDE_GEOFENCE";
      } else {
        verificationStatus = "NEEDS_REVIEW";
      }
      decisionReason = evalRes.reason;
    }

    // Optional attendance link (ONLY when site explicitly enables countsForAttendance AND accepted!)
    let attendancePunchEventId: string | null = null;
    if (
      visit.site.countsForAttendance &&
      verificationStatus === "ACCEPTED" &&
      !conflictCode
    ) {
      attendancePunchEventId = await maybeCreateLinkedAttendancePunchTx(tx, {
        organizationId: actor.organizationId,
        employeeId: employee.id,
        workplaceId: visit.workplaceId ?? employee.primaryWorkplaceId,
        timezone: visit.timezone,
        clientEventId: data.clientEventId,
        eventType: data.eventType as FieldEventType,
        capturedAt,
        workDate: visit.scheduledDate,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        accuracyMeters: data.accuracyMeters ?? null,
        distanceMeters,
        radiusMeters,
        siteName: visit.site.name,
        isSimulated: data.isSimulatedLocation,
      });
    }

    const event = await tx.fieldVisitEvent.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        visitId: visit.id,
        employeeId: employee.id,
        clientEventId: data.clientEventId,
        eventType: data.eventType as FieldEventType,
        methodUsed: data.method,
        capturedAtUtc: capturedAt,
        receivedAtUtc: new Date(),
        isOfflineSync: data.isOfflineSync,
        locationStatus: data.locationStatus as LocationStatus,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        accuracyMeters: data.accuracyMeters ?? null,
        distanceMeters,
        geofenceRadiusMeters: radiusMeters,
        verificationStatus,
        decisionReason,
        conflictCode,
        expectedAssignmentVersion: data.expectedAssignmentVersion ?? null,
        isSimulatedLocation: data.isSimulatedLocation,
        photoDataUrl: data.photoDataUrl ?? null,
        signOffName: data.signOffName ?? null,
        signOffNote: data.signOffNote ?? null,
        note: data.note ?? null,
        attendancePunchEventId,
      },
    });

    // Update visit status cleanly (never overwrite a reassigned/cancelled visit status silently!).
    if (!conflictCode) {
      let nextStatus: FieldVisitStatus = visit.status;
      if (verificationStatus === "NEEDS_REVIEW") {
        nextStatus = "NEEDS_REVIEW";
      } else if (verificationStatus === "ACCEPTED") {
        nextStatus = data.eventType === "CHECK_IN" ? "IN_PROGRESS" : "COMPLETED";
      }
      await tx.fieldVisit.update({
        where: { id: visit.id },
        data: {
          status: nextStatus,
          lastEventStatus: verificationStatus,
          reviewReason:
            verificationStatus === "NEEDS_REVIEW" ? decisionReason : visit.reviewReason,
          ...(verificationStatus === "ACCEPTED" && data.eventType === "CHECK_IN"
            ? { checkInAt: capturedAt }
            : {}),
          ...(verificationStatus === "ACCEPTED" && data.eventType === "CHECK_OUT"
            ? { checkOutAt: capturedAt }
            : {}),
        },
      });
    } else if (visit.status !== "CANCELLED" && visit.assignedEmployeeId === employee.id) {
      await tx.fieldVisit.update({
        where: { id: visit.id },
        data: {
          status: "NEEDS_REVIEW",
          lastEventStatus: "NEEDS_REVIEW",
          reviewReason: decisionReason,
        },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: `field.visit_${data.eventType.toLowerCase()}`,
      entityType: "field_visit",
      entityId: visit.id,
      metadata: {
        clientEventId: data.clientEventId,
        method: data.method,
        verificationStatus,
        conflictCode,
        isOfflineSync: data.isOfflineSync,
        linkedAttendance: Boolean(attendancePunchEventId),
      },
      correlationId,
    });

    return {
      duplicate: false,
      event,
      verificationStatus,
      conflictCode,
      reason: decisionReason,
      attendancePunchEventId,
    };
  });
}

export async function reviewFieldVisit(
  prisma: PrismaClient,
  actor: ActorScope,
  visitId: string,
  input: z.input<typeof reviewVisitSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot review field visits.");
  const data = reviewVisitSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const visit = await tx.fieldVisit.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: visitId },
      },
      include: {
        events: { orderBy: { capturedAtUtc: "desc" }, take: 1 },
      },
    });
    if (!visit) throw new AppError("NOT_FOUND", "Field visit not found.");
    assertManagerBranchScope(actor, visit.workplaceId, "review this visit");

    const latestEvent = visit.events[0];
    let nextStatus: FieldVisitStatus = visit.status;
    if (data.decision === "APPROVE") {
      nextStatus =
        latestEvent?.eventType === "CHECK_OUT" ? "COMPLETED" : "IN_PROGRESS";
    } else if (visit.status === "NEEDS_REVIEW") {
      nextStatus = visit.checkInAt ? "IN_PROGRESS" : "ASSIGNED";
    }

    const updated = await tx.fieldVisit.update({
      where: { id: visit.id },
      data: {
        status: nextStatus,
        reviewedByUserId: actor.userId,
        reviewedAt: new Date(),
        decisionNote: data.note,
        ...(data.decision === "APPROVE" && latestEvent?.eventType === "CHECK_IN"
          ? { checkInAt: latestEvent.capturedAtUtc }
          : {}),
        ...(data.decision === "APPROVE" && latestEvent?.eventType === "CHECK_OUT"
          ? { checkOutAt: latestEvent.capturedAtUtc }
          : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: `field.visit_review_${data.decision.toLowerCase()}`,
      entityType: "field_visit",
      entityId: visit.id,
      metadata: { decision: data.decision, note: data.note, nextStatus },
      correlationId,
    });

    return updated;
  });
}

export async function listFieldAdminData(
  prisma: PrismaClient,
  actor: ActorScope,
  dateFilter?: string,
) {
  assertPermission(actor.role, "field:manage", "You cannot access field management.");
  const canAll = hasPermission(actor.role, "field:read:all");
  const branchScope = canAll ? {} : { workplaceId: actor.workplaceId ?? "00000000-0000-0000-0000-000000000000" };

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [territories, sites, visits, employees] = await Promise.all([
      tx.fieldTerritory.findMany({
        where: { organizationId: actor.organizationId, ...branchScope },
        orderBy: { name: "asc" },
      }),
      tx.fieldSite.findMany({
        where: {
          organizationId: actor.organizationId,
          ...(canAll
            ? {}
            : {
                OR: [
                  { territory: { workplaceId: actor.workplaceId } },
                  { territoryId: null },
                ],
              }),
        },
        include: { territory: { select: { id: true, name: true, workplaceId: true } } },
        orderBy: { name: "asc" },
      }),
      tx.fieldVisit.findMany({
        where: {
          organizationId: actor.organizationId,
          ...branchScope,
          ...(dateFilter ? { scheduledDate: parseIsoDate(dateFilter) } : {}),
        },
        include: {
          site: {
            select: {
              id: true,
              code: true,
              name: true,
              customerName: true,
              address: true,
              verificationMethod: true,
              geofenceRadiusMeters: true,
              countsForAttendance: true,
              siteQrHint: true,
            },
          },
          territory: { select: { id: true, name: true } },
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          events: {
            orderBy: { capturedAtUtc: "desc" },
            include: { employee: { select: { fullName: true, employeeCode: true } } },
          },
          reviewedBy: { select: { displayName: true } },
        },
        orderBy: [{ scheduledDate: "asc" }, { windowStartLocal: "asc" }, { createdAt: "desc" }],
        take: 200,
      }),
      tx.employee.findMany({
        where: {
          organizationId: actor.organizationId,
          status: "ACTIVE",
          ...(canAll ? {} : { primaryWorkplaceId: actor.workplaceId ?? "00000000-0000-0000-0000-000000000000" }),
        },
        select: { id: true, employeeCode: true, fullName: true, primaryWorkplaceId: true },
        orderBy: { fullName: "asc" },
      }),
    ]);

    return {
      territories,
      sites: sites.map((s) => ({ ...s, siteQrTokenHash: undefined })),
      visits: visits.map((v) => ({
        ...v,
        scheduledDate: toIsoDate(v.scheduledDate),
        checkInAt: v.checkInAt?.toISOString() ?? null,
        checkOutAt: v.checkOutAt?.toISOString() ?? null,
        reviewedAt: v.reviewedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
        events: v.events.map((e) => ({
          ...e,
          capturedAtUtc: e.capturedAtUtc.toISOString(),
          receivedAtUtc: e.receivedAtUtc.toISOString(),
          createdAt: e.createdAt.toISOString(),
        })),
      })),
      employees,
    };
  });
}

export async function listMyVisitsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "field:visit:self", "You cannot view field visits.");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { organizationId: actor.organizationId, userId: actor.userId },
      select: { id: true, employeeCode: true, fullName: true },
    });
    if (!employee) {
      return { linked: false as const, visits: [] };
    }

    const visits = await tx.fieldVisit.findMany({
      where: {
        organizationId: actor.organizationId,
        assignedEmployeeId: employee.id,
      },
      include: {
        site: {
          select: {
            id: true,
            code: true,
            name: true,
            customerName: true,
            address: true,
            latitude: true,
            longitude: true,
            geofenceRadiusMeters: true,
            verificationMethod: true,
            requirePhoto: true,
            requireSignOff: true,
            countsForAttendance: true,
          },
        },
        territory: { select: { name: true } },
        events: {
          where: { employeeId: employee.id },
          orderBy: { capturedAtUtc: "desc" },
          take: 5,
        },
      },
      orderBy: [{ scheduledDate: "asc" }, { windowStartLocal: "asc" }],
      take: 60,
    });

    return {
      linked: true as const,
      employee,
      visits: visits.map((v) => ({
        ...v,
        scheduledDate: toIsoDate(v.scheduledDate),
        checkInAt: v.checkInAt?.toISOString() ?? null,
        checkOutAt: v.checkOutAt?.toISOString() ?? null,
        reviewedAt: v.reviewedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
        events: v.events.map((e) => ({
          ...e,
          capturedAtUtc: e.capturedAtUtc.toISOString(),
          receivedAtUtc: e.receivedAtUtc.toISOString(),
          createdAt: e.createdAt.toISOString(),
        })),
      })),
    };
  });
}

export async function getVisitDetailForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  visitId: string,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const visit = await tx.fieldVisit.findUnique({
      where: {
        organizationId_id: { organizationId: actor.organizationId, id: visitId },
      },
      include: {
        site: true,
        employee: { select: { id: true, userId: true, fullName: true, employeeCode: true } },
        events: { orderBy: { capturedAtUtc: "desc" } },
      },
    });
    if (!visit) throw new AppError("NOT_FOUND", "Field visit not found.");

    const isOwner = visit.employee.userId === actor.userId;
    if (!isOwner) {
      assertManagerBranchScope(actor, visit.workplaceId, "view this visit");
    }

    return {
      ...visit,
      site: { ...visit.site, siteQrTokenHash: undefined },
      scheduledDate: toIsoDate(visit.scheduledDate),
    };
  });
}
