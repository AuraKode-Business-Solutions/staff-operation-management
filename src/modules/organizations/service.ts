/**
 * Organization onboarding, switching, capabilities, branches, and departments (Phase 2).
 * Business logic stays outside React components and route handlers.
 */

import { randomUUID } from "node:crypto";
import type {
  CapabilityKey,
  IndustryTemplate,
  Prisma,
  PrismaClient,
  RoundingRule,
  WorkplaceType,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext, withUserContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { STARTER_TEMPLATES } from "../templates/catalog";

export const INDUSTRY_TEMPLATES = [
  "OFFICE",
  "RETAIL",
  "WAREHOUSE_DISTRIBUTION",
  "HOSPITALITY",
  "FIELD_SALES_SERVICES",
] as const;

export const CAPABILITY_KEYS = [
  "employee_portal",
  "shifts",
  "geofence",
  "breaks",
  "kiosk",
  "field_sales",
  "leave",
  "expenses",
  "payroll",
] as const satisfies readonly CapabilityKey[];

const DEFAULT_CAPABILITIES_BY_TEMPLATE: Record<
  IndustryTemplate,
  Record<CapabilityKey, boolean>
> = {
  OFFICE: {
    employee_portal: true,
    shifts: true,
    geofence: true,
    breaks: true,
    kiosk: false,
    field_sales: false,
    leave: true,
    expenses: false,
    payroll: true,
  },
  RETAIL: {
    employee_portal: true,
    shifts: true,
    geofence: true,
    breaks: true,
    kiosk: true,
    field_sales: false,
    leave: true,
    expenses: false,
    payroll: true,
  },
  WAREHOUSE_DISTRIBUTION: {
    employee_portal: true,
    shifts: true,
    geofence: true,
    breaks: true,
    kiosk: true,
    field_sales: true,
    leave: true,
    expenses: true,
    payroll: true,
  },
  HOSPITALITY: {
    employee_portal: true,
    shifts: true,
    geofence: true,
    breaks: true,
    kiosk: true,
    field_sales: false,
    leave: true,
    expenses: false,
    payroll: true,
  },
  FIELD_SALES_SERVICES: {
    employee_portal: true,
    shifts: true,
    geofence: true,
    breaks: false,
    kiosk: false,
    field_sales: true,
    leave: true,
    expenses: true,
    payroll: true,
  },
};

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and hyphens."),
  industryTemplate: z.enum(INDUSTRY_TEMPLATES).default("OFFICE"),
  timezone: z.string().trim().min(1).max(64).default("Asia/Kolkata"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO 4217 currency code.")
    .default("INR"),
  roundingRule: z
    .enum(["HALF_UP", "HALF_EVEN", "DOWN", "UP"])
    .default("HALF_UP"),
});

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  roundingRule: z.enum(["HALF_UP", "HALF_EVEN", "DOWN", "UP"]).optional(),
});

export const updateCapabilitiesSchema = z.object({
  capabilities: z.array(
    z.object({
      key: z.enum(CAPABILITY_KEYS),
      enabled: z.boolean(),
    }),
  ).min(1),
});

export const createWorkplaceSchema = z.object({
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
});

export const createDepartmentSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{1,23}$/, "Use 2-24 chars: A-Z, 0-9, _ or -."),
  name: z.string().trim().min(2).max(120),
});

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function createOrganizationWithOwner(
  prisma: PrismaClient,
  input: z.infer<typeof createOrganizationSchema>,
  user: { id: string; sessionId: string },
  correlationId?: string,
) {
  const data = createOrganizationSchema.parse(input);
  if (!isValidTimeZone(data.timezone)) {
    throw new AppError("VALIDATION_ERROR", `Invalid IANA timezone: "${data.timezone}".`);
  }

  const orgId = randomUUID();
  const defaults = DEFAULT_CAPABILITIES_BY_TEMPLATE[data.industryTemplate];

  try {
    const org = await withTenantContext(prisma, orgId, async (tx) => {
      const created = await tx.organization.create({
        data: {
          id: orgId,
          slug: data.slug,
          name: data.name,
          industryTemplate: data.industryTemplate,
          timezone: data.timezone,
          currency: data.currency,
          roundingRule: data.roundingRule as RoundingRule,
          isSynthetic: false,
        },
      });

      await tx.organizationCapability.createMany({
        data: CAPABILITY_KEYS.map((key) => ({
          id: randomUUID(),
          organizationId: orgId,
          capabilityKey: key,
          enabled: defaults[key],
        })),
      });

      // Seed initial published org-default ATTENDANCE policy from the chosen starter template
      // so newly onboarded orgs (e.g. Retail vs Office) immediately reflect their template rules.
      const templateDef = STARTER_TEMPLATES[data.industryTemplate];
      await tx.policyVersion.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          domain: "ATTENDANCE",
          scopeType: "ORGANIZATION",
          scopeId: null,
          name: `${templateDef.label} Template Default`,
          version: 1,
          status: "PUBLISHED",
          effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
          effectiveTo: null,
          rules: templateDef.defaultAttendanceRules as unknown as Prisma.InputJsonValue,
          authorUserId: user.id,
          publishedByUserId: user.id,
          publishedAt: new Date(),
        },
      });

      await tx.organizationMembership.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          userId: user.id,
          role: "OWNER",
          workplaceId: null,
          status: "ACTIVE",
        },
      });

      // Set active organization on the caller's verified database session immediately.
      await tx.authSession.update({
        where: { id: user.sessionId },
        data: { activeOrganizationId: orgId },
      });

      await recordAuditEventTx(tx, {
        organizationId: orgId,
        actorType: "USER",
        actorId: user.id,
        action: "organization.created",
        entityType: "organization",
        entityId: orgId,
        metadata: {
          slug: created.slug,
          template: created.industryTemplate,
          currency: created.currency,
          timezone: created.timezone,
        },
        correlationId,
      });

      return created;
    });

    return org;
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError(
        "CONFLICT",
        `An organization with slug "${data.slug}" already exists.`,
      );
    }
    throw err;
  }
}

export async function switchActiveOrganization(
  prisma: PrismaClient,
  params: { userId: string; sessionId: string; organizationId: string },
  correlationId?: string,
) {
  const membership = await withUserContext(prisma, params.userId, (tx) =>
    tx.organizationMembership.findFirst({
      where: {
        userId: params.userId,
        organizationId: params.organizationId,
        status: "ACTIVE",
      },
      include: {
        organization: {
          select: { id: true, slug: true, name: true, industryTemplate: true },
        },
        workplace: { select: { id: true, name: true } },
      },
    }),
  );

  if (!membership) {
    throw new AppError(
      "FORBIDDEN",
      "You do not have an active membership in the requested organization.",
    );
  }

  await withTenantContext(prisma, params.organizationId, async (tx) => {
    await tx.authSession.update({
      where: { id: params.sessionId },
      data: { activeOrganizationId: params.organizationId },
    });

    await recordAuditEventTx(tx, {
      organizationId: params.organizationId,
      actorType: "USER",
      actorId: params.userId,
      action: "organization.switched",
      entityType: "organization",
      entityId: params.organizationId,
      metadata: {
        role: membership.role,
        workplaceId: membership.workplaceId,
      },
      correlationId,
    });
  });

  return {
    organizationId: membership.organization.id,
    organizationSlug: membership.organization.slug,
    organizationName: membership.organization.name,
    role: membership.role,
    workplaceId: membership.workplaceId,
    workplaceName: membership.workplace?.name ?? null,
  };
}

export async function getOrganizationDetails(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [organization, capabilities] = await Promise.all([
      tx.organization.findUnique({
        where: { id: actor.organizationId },
      }),
      tx.organizationCapability.findMany({
        where: { organizationId: actor.organizationId },
        orderBy: { capabilityKey: "asc" },
      }),
    ]);

    if (!organization) {
      throw new AppError("NOT_FOUND", "Organization not found.");
    }

    return {
      organization,
      capabilities: capabilities.map((c) => ({
        key: c.capabilityKey,
        enabled: c.enabled,
        updatedAt: c.updatedAt,
      })),
    };
  });
}

export async function updateOrganizationSettings(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof updateOrganizationSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "org:settings:write");
  const data = updateOrganizationSchema.parse(input);
  if (data.timezone && !isValidTimeZone(data.timezone)) {
    throw new AppError("VALIDATION_ERROR", `Invalid IANA timezone: "${data.timezone}".`);
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const updated = await tx.organization.update({
      where: { id: actor.organizationId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
        ...(data.currency !== undefined ? { currency: data.currency } : {}),
        ...(data.roundingRule !== undefined
          ? { roundingRule: data.roundingRule }
          : {}),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "organization.updated",
      entityType: "organization",
      entityId: actor.organizationId,
      metadata: {
        changedFields: Object.keys(data),
      },
      correlationId,
    });

    return updated;
  });
}

export async function updateOrganizationCapabilities(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof updateCapabilitiesSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "org:capabilities:write");
  const data = updateCapabilitiesSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    for (const item of data.capabilities) {
      await tx.organizationCapability.upsert({
        where: {
          organizationId_capabilityKey: {
            organizationId: actor.organizationId,
            capabilityKey: item.key,
          },
        },
        create: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          capabilityKey: item.key,
          enabled: item.enabled,
        },
        update: { enabled: item.enabled },
      });
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "capability.updated",
      entityType: "organization",
      entityId: actor.organizationId,
      metadata: {
        changes: data.capabilities,
      },
      correlationId,
    });

    return tx.organizationCapability.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: { capabilityKey: "asc" },
    });
  });
}

export async function listWorkplacesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "branch:read");

  return withTenantContext(prisma, actor.organizationId, (tx) => {
    const canSeeAll =
      hasPermission(actor.role, "employee:read:all") ||
      actor.workplaceId === null;

    if (!canSeeAll && actor.workplaceId) {
      return tx.workplace.findMany({
        where: {
          organizationId: actor.organizationId,
          id: actor.workplaceId,
        },
        orderBy: { name: "asc" },
      });
    }

    return tx.workplace.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: { name: "asc" },
    });
  });
}

export async function createWorkplace(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createWorkplaceSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "branch:write");
  const data = createWorkplaceSchema.parse(input);

  try {
    return await withTenantContext(prisma, actor.organizationId, async (tx) => {
      const org = await tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { timezone: true },
      });
      const timezone = data.timezone ?? org?.timezone ?? "Asia/Kolkata";
      if (!isValidTimeZone(timezone)) {
        throw new AppError("VALIDATION_ERROR", `Invalid IANA timezone: "${timezone}".`);
      }

      const created = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          code: data.code,
          name: data.name,
          type: data.type as WorkplaceType,
          timezone,
          geofenceRadiusMeters: 50,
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
          name: created.name,
          type: created.type,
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
        `A branch with code "${data.code}" already exists in this organization.`,
      );
    }
    throw err;
  }
}

export async function listDepartmentsForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "department:read");
  return withTenantContext(prisma, actor.organizationId, (tx) =>
    tx.department.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: { name: "asc" },
    }),
  );
}

export async function createDepartment(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createDepartmentSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "department:write");
  const data = createDepartmentSchema.parse(input);

  try {
    return await withTenantContext(prisma, actor.organizationId, async (tx) => {
      const created = await tx.department.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          code: data.code,
          name: data.name,
        },
      });

      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "department.created",
        entityType: "department",
        entityId: created.id,
        metadata: { code: created.code, name: created.name },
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
        `A department with code "${data.code}" already exists in this organization.`,
      );
    }
    throw err;
  }
}
