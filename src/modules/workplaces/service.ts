/**
 * Phase 3 workplace configuration & authorized alternate work locations service.
 * Enforces permissions, manager branch scope, coordinate validation, and module capabilities.
 */

import { randomUUID } from "node:crypto";
import type {
  AttendanceMethod,
  PrismaClient,
  WorkplaceType,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import {
  assertCapabilityEnabled,
  getCapabilityMapTx,
  type CapabilityMap,
} from "../organizations/capabilities";
import { isValidTimeZone } from "../organizations/service";
import { ATTENDANCE_METHODS } from "../policies/types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const workplaceCoordsRefine = (data: {
  latitude?: number | null;
  longitude?: number | null;
}) => {
  const hasLat = data.latitude !== undefined && data.latitude !== null;
  const hasLng = data.longitude !== undefined && data.longitude !== null;
  return hasLat === hasLng;
};

export const createWorkplacePhase3Schema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9_-]{1,23}$/, "Use 2-24 chars: A-Z, 0-9, _ or -."),
    name: z.string().trim().min(2).max(120),
    type: z
      .enum([
        "OFFICE",
        "RETAIL_BRANCH",
        "WAREHOUSE",
        "FIELD_TERRITORY",
        "CUSTOMER_SITE",
      ])
      .default("OFFICE"),
    timezone: z.string().trim().min(1).max(64).optional(),
    geofenceRadiusMeters: z.number().int().min(10).max(5000).default(50),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    allowRemoteAttendance: z.boolean().default(false),
    permittedAttendanceMethods: z
      .array(z.enum(ATTENDANCE_METHODS))
      .min(1)
      .default(["GEOFENCE"]),
  })
  .refine(workplaceCoordsRefine, {
    message: "Provide both latitude and longitude together, or leave both empty.",
    path: ["latitude"],
  });

export const updateWorkplacePhase3Schema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    type: z
      .enum([
        "OFFICE",
        "RETAIL_BRANCH",
        "WAREHOUSE",
        "FIELD_TERRITORY",
        "CUSTOMER_SITE",
      ])
      .optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    geofenceRadiusMeters: z.number().int().min(10).max(5000).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    allowRemoteAttendance: z.boolean().optional(),
    permittedAttendanceMethods: z.array(z.enum(ATTENDANCE_METHODS)).min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(workplaceCoordsRefine, {
    message: "Provide both latitude and longitude together, or leave both empty.",
    path: ["latitude"],
  });

export const assignAlternateWorkplaceSchema = z.object({
  employeeId: z.string().uuid(),
  workplaceId: z.string().uuid(),
  effectiveFrom: z.string().regex(ISO_DATE_RE).optional().nullable(),
  effectiveTo: z.string().regex(ISO_DATE_RE).optional().nullable(),
  reason: z.string().trim().max(240).optional().nullable(),
});

function checkWorkplaceCapabilities(
  caps: CapabilityMap,
  type: WorkplaceType | undefined,
  methods: AttendanceMethod[] | undefined,
): void {
  if (type === "FIELD_TERRITORY" || type === "CUSTOMER_SITE") {
    assertCapabilityEnabled(
      caps,
      "field_sales",
      `configure ${type} field workplaces`,
    );
  }
  if (methods?.includes("FIELD_VISIT")) {
    assertCapabilityEnabled(
      caps,
      "field_sales",
      "enable FIELD_VISIT attendance method",
    );
  }
  if (methods?.includes("KIOSK")) {
    assertCapabilityEnabled(caps, "kiosk", "enable KIOSK attendance method");
  }
  if (methods?.includes("GEOFENCE")) {
    assertCapabilityEnabled(
      caps,
      "geofence",
      "enable GEOFENCE attendance method",
    );
  }
}

export async function createConfiguredWorkplace(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createWorkplacePhase3Schema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "branch:write");
  const data = createWorkplacePhase3Schema.parse(input);

  const uniqueMethods = Array.from(
    new Set<AttendanceMethod>(data.permittedAttendanceMethods),
  );
  if (data.allowRemoteAttendance && !uniqueMethods.includes("REMOTE")) {
    uniqueMethods.push("REMOTE");
  }

  try {
    return await withTenantContext(prisma, actor.organizationId, async (tx) => {
      const caps = await getCapabilityMapTx(tx, actor.organizationId);
      checkWorkplaceCapabilities(caps, data.type, uniqueMethods);

      const org = await tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { timezone: true },
      });
      const timezone = data.timezone ?? org?.timezone ?? "Asia/Kolkata";
      if (!isValidTimeZone(timezone)) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Invalid IANA timezone: "${timezone}".`,
        );
      }

      const created = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          code: data.code,
          name: data.name,
          type: data.type,
          timezone,
          geofenceRadiusMeters: data.geofenceRadiusMeters,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          allowRemoteAttendance: data.allowRemoteAttendance,
          permittedAttendanceMethods: uniqueMethods,
          isActive: true,
        },
      });

      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "workplace.created",
        entityType: "workplace",
        entityId: created.id,
        metadata: {
          code: created.code,
          type: created.type,
          geofenceRadiusMeters: created.geofenceRadiusMeters,
          allowRemoteAttendance: created.allowRemoteAttendance,
          permittedAttendanceMethods: created.permittedAttendanceMethods,
        },
        correlationId,
      });

      return created;
    });
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError(
        "CONFLICT",
        `A workplace with code "${data.code}" already exists.`,
      );
    }
    throw err;
  }
}

export async function updateConfiguredWorkplace(
  prisma: PrismaClient,
  actor: ActorScope,
  workplaceId: string,
  input: z.infer<typeof updateWorkplacePhase3Schema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "branch:write");
  // Defense in depth: even if branch:write were ever delegated to a scoped role,
  // prevent modifying any workplace outside assigned scope.
  if (actor.workplaceId !== null && actor.workplaceId !== workplaceId) {
    throw new AppError(
      "FORBIDDEN",
      "You cannot modify a workplace outside your assigned scope.",
    );
  }

  const data = updateWorkplacePhase3Schema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.workplace.findUnique({
      where: { id: workplaceId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Workplace not found.");
    }

    const caps = await getCapabilityMapTx(tx, actor.organizationId);
    const nextMethods = data.permittedAttendanceMethods
      ? Array.from(new Set<AttendanceMethod>(data.permittedAttendanceMethods))
      : undefined;

    if (nextMethods && (data.allowRemoteAttendance ?? existing.allowRemoteAttendance)) {
      if (!nextMethods.includes("REMOTE")) nextMethods.push("REMOTE");
    }

    checkWorkplaceCapabilities(caps, data.type, nextMethods);

    if (data.timezone && !isValidTimeZone(data.timezone)) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Invalid IANA timezone: "${data.timezone}".`,
      );
    }

    const nextLat =
      data.latitude !== undefined ? data.latitude : existing.latitude;
    const nextLng =
      data.longitude !== undefined ? data.longitude : existing.longitude;
    if ((nextLat === null) !== (nextLng === null)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide both latitude and longitude together, or leave both empty.",
      );
    }

    const updated = await tx.workplace.update({
      where: { id: workplaceId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.type !== undefined ? { type: data.type } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
        ...(data.geofenceRadiusMeters !== undefined
          ? { geofenceRadiusMeters: data.geofenceRadiusMeters }
          : {}),
        ...(data.latitude !== undefined ? { latitude: data.latitude } : {}),
        ...(data.longitude !== undefined ? { longitude: data.longitude } : {}),
        ...(data.allowRemoteAttendance !== undefined
          ? { allowRemoteAttendance: data.allowRemoteAttendance }
          : {}),
        ...(nextMethods !== undefined
          ? { permittedAttendanceMethods: nextMethods }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "workplace.updated",
      entityType: "workplace",
      entityId: updated.id,
      metadata: {
        changedFields: Object.keys(data),
        geofenceRadiusMeters: updated.geofenceRadiusMeters,
        allowRemoteAttendance: updated.allowRemoteAttendance,
        permittedAttendanceMethods: updated.permittedAttendanceMethods,
      },
      correlationId,
    });

    return updated;
  });
}

export async function listAlternateWorkplacesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId?: string,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const canSeeAll = hasPermission(actor.role, "employee:read:all");
    const isBranchManager = hasPermission(actor.role, "employee:read:branch");

    if (!canSeeAll && !isBranchManager) {
      const self = await tx.employee.findFirst({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        select: { id: true },
      });
      if (!self) return [];
      if (employeeId && employeeId !== self.id) return [];
      return tx.employeeAlternateWorkplace.findMany({
        where: { organizationId: actor.organizationId, employeeId: self.id },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          workplace: { select: { id: true, code: true, name: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
      });
    }

    return tx.employeeAlternateWorkplace.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(employeeId ? { employeeId } : {}),
        ...(isBranchManager && !canSeeAll && actor.workplaceId
          ? {
              employee: { primaryWorkplaceId: actor.workplaceId },
            }
          : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        workplace: { select: { id: true, code: true, name: true, type: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  });
}

export async function assignAlternateWorkplace(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof assignAlternateWorkplaceSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "workplace:alternate:manage");
  const data = assignAlternateWorkplaceSchema.parse(input);

  if (
    data.effectiveFrom &&
    data.effectiveTo &&
    data.effectiveTo < data.effectiveFrom
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "effectiveTo cannot be earlier than effectiveFrom.",
    );
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [emp, wp] = await Promise.all([
      tx.employee.findFirst({
        where: { id: data.employeeId, organizationId: actor.organizationId },
        select: { id: true, employeeCode: true },
      }),
      tx.workplace.findFirst({
        where: { id: data.workplaceId, organizationId: actor.organizationId },
        select: { id: true, code: true, type: true },
      }),
    ]);

    if (!emp) {
      throw new AppError("NOT_FOUND", "Employee not found in this organization.");
    }
    if (!wp) {
      throw new AppError("NOT_FOUND", "Workplace not found in this organization.");
    }

    const row = await tx.employeeAlternateWorkplace.upsert({
      where: {
        organizationId_employeeId_workplaceId: {
          organizationId: actor.organizationId,
          employeeId: data.employeeId,
          workplaceId: data.workplaceId,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        employeeId: data.employeeId,
        workplaceId: data.workplaceId,
        effectiveFrom: data.effectiveFrom
          ? new Date(`${data.effectiveFrom}T00:00:00.000Z`)
          : null,
        effectiveTo: data.effectiveTo
          ? new Date(`${data.effectiveTo}T00:00:00.000Z`)
          : null,
        reason: data.reason || null,
        approvedByUserId: actor.userId,
        isActive: true,
      },
      update: {
        effectiveFrom: data.effectiveFrom
          ? new Date(`${data.effectiveFrom}T00:00:00.000Z`)
          : null,
        effectiveTo: data.effectiveTo
          ? new Date(`${data.effectiveTo}T00:00:00.000Z`)
          : null,
        reason: data.reason || null,
        approvedByUserId: actor.userId,
        isActive: true,
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        workplace: { select: { id: true, code: true, name: true, type: true } },
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "workplace.alternate_assigned",
      entityType: "employee_alternate_workplace",
      entityId: row.id,
      metadata: {
        employeeCode: emp.employeeCode,
        workplaceCode: wp.code,
        effectiveFrom: data.effectiveFrom ?? null,
        effectiveTo: data.effectiveTo ?? null,
      },
      correlationId,
    });

    return row;
  });
}

export async function removeAlternateWorkplace(
  prisma: PrismaClient,
  actor: ActorScope,
  alternateId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "workplace:alternate:manage");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.employeeAlternateWorkplace.findUnique({
      where: { id: alternateId },
    });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Alternate workplace assignment not found.");
    }

    await tx.employeeAlternateWorkplace.delete({
      where: { id: alternateId },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "workplace.alternate_removed",
      entityType: "employee_alternate_workplace",
      entityId: alternateId,
      metadata: {
        employeeId: existing.employeeId,
        workplaceId: existing.workplaceId,
      },
      correlationId,
    });

    return { removed: true, id: alternateId };
  });
}
