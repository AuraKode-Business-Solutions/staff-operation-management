/**
 * Idempotent synthetic fixture seeder.
 *
 * SAFETY GUARD:
 * Refuses to execute unless:
 *   1. NODE_ENV !== "production"
 *   2. ALLOW_SYNTHETIC_FIXTURES === "true"
 *
 * Runs each tenant's writes inside a transaction with transaction-local
 * `app.current_organization_id` so it works properly under PostgreSQL RLS.
 */

import "dotenv/config";
import { PrismaClient, type CapabilityKey } from "@prisma/client";
import {
  SYNTHETIC_TENANTS,
  SYNTHETIC_USERS,
} from "../fixtures/synthetic-tenants";

function assertSafeToSeed(): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "ABORT: Refusing to seed synthetic fixtures when NODE_ENV=production.",
    );
  }
  if (process.env.ALLOW_SYNTHETIC_FIXTURES !== "true") {
    throw new Error(
      'ABORT: Set ALLOW_SYNTHETIC_FIXTURES="true" explicitly to seed synthetic fixtures.',
    );
  }
}

async function main(): Promise<void> {
  assertSafeToSeed();

  const prisma = new PrismaClient();
  try {
    // 1. Seed global synthetic user account placeholders (no passwords / auth secrets)
    for (const user of SYNTHETIC_USERS) {
      await prisma.userAccount.upsert({
        where: { id: user.id },
        create: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          status: "ACTIVE",
          isSynthetic: true,
        },
        update: {
          email: user.email,
          displayName: user.displayName,
          status: "ACTIVE",
          isSynthetic: true,
        },
      });
    }

    // 2. Seed each synthetic tenant inside its own RLS tenant context
    for (const tenant of SYNTHETIC_TENANTS) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${tenant.id}, true)`;

        await tx.organization.upsert({
          where: { id: tenant.id },
          create: {
            id: tenant.id,
            slug: tenant.slug,
            name: tenant.name,
            industryTemplate: tenant.industryTemplate,
            timezone: tenant.timezone,
            currency: tenant.currency,
            roundingRule: tenant.roundingRule,
            isSynthetic: true,
          },
          update: {
            slug: tenant.slug,
            name: tenant.name,
            industryTemplate: tenant.industryTemplate,
            timezone: tenant.timezone,
            currency: tenant.currency,
            roundingRule: tenant.roundingRule,
            isSynthetic: true,
          },
        });

        for (const [key, enabled] of Object.entries(tenant.capabilities)) {
          const capabilityKey = key as CapabilityKey;
          await tx.organizationCapability.upsert({
            where: {
              organizationId_capabilityKey: {
                organizationId: tenant.id,
                capabilityKey,
              },
            },
            create: {
              organizationId: tenant.id,
              capabilityKey,
              enabled,
            },
            update: {
              enabled,
            },
          });
        }

        for (const wp of tenant.workplaces) {
          await tx.workplace.upsert({
            where: { id: wp.id },
            create: {
              id: wp.id,
              organizationId: tenant.id,
              code: wp.code,
              name: wp.name,
              type: wp.type,
              timezone: wp.timezone,
              geofenceRadiusMeters: wp.geofenceRadiusMeters,
              latitude: wp.latitude,
              longitude: wp.longitude,
              isActive: true,
            },
            update: {
              code: wp.code,
              name: wp.name,
              type: wp.type,
              timezone: wp.timezone,
              geofenceRadiusMeters: wp.geofenceRadiusMeters,
              latitude: wp.latitude,
              longitude: wp.longitude,
              isActive: true,
            },
          });
        }

        for (const dept of tenant.departments) {
          await tx.department.upsert({
            where: { id: dept.id },
            create: {
              id: dept.id,
              organizationId: tenant.id,
              code: dept.code,
              name: dept.name,
            },
            update: {
              code: dept.code,
              name: dept.name,
            },
          });
        }

        for (const membership of tenant.memberships) {
          await tx.organizationMembership.upsert({
            where: { id: membership.id },
            create: {
              id: membership.id,
              organizationId: tenant.id,
              userId: membership.userId,
              role: membership.role,
              workplaceId: membership.workplaceId,
              status: "ACTIVE",
            },
            update: {
              role: membership.role,
              workplaceId: membership.workplaceId,
              status: "ACTIVE",
            },
          });
        }

        // Insert employees sequentially so manager references exist in order
        for (const emp of tenant.employees) {
          await tx.employee.upsert({
            where: { id: emp.id },
            create: {
              id: emp.id,
              organizationId: tenant.id,
              userId: emp.userId,
              employeeCode: emp.employeeCode,
              fullName: emp.fullName,
              employmentType: emp.employmentType,
              status: "ACTIVE",
              primaryWorkplaceId: emp.primaryWorkplaceId,
              departmentId: emp.departmentId,
              managerEmployeeId: emp.managerEmployeeId,
              joinDate: new Date(`${emp.joinDate}T00:00:00.000Z`),
            },
            update: {
              userId: emp.userId,
              employeeCode: emp.employeeCode,
              fullName: emp.fullName,
              employmentType: emp.employmentType,
              status: "ACTIVE",
              primaryWorkplaceId: emp.primaryWorkplaceId,
              departmentId: emp.departmentId,
              managerEmployeeId: emp.managerEmployeeId,
              joinDate: new Date(`${emp.joinDate}T00:00:00.000Z`),
            },
          });
        }

        for (const device of tenant.devices) {
          await tx.deviceRegistration.upsert({
            where: { id: device.id },
            create: {
              id: device.id,
              organizationId: tenant.id,
              workplaceId: device.workplaceId,
              deviceCode: device.deviceCode,
              label: device.label,
              type: device.type,
              status: device.status,
              lastHeartbeatAt: device.lastHeartbeatAt
                ? new Date(device.lastHeartbeatAt)
                : null,
              isSynthetic: true,
            },
            update: {
              workplaceId: device.workplaceId,
              deviceCode: device.deviceCode,
              label: device.label,
              type: device.type,
              status: device.status,
              lastHeartbeatAt: device.lastHeartbeatAt
                ? new Date(device.lastHeartbeatAt)
                : null,
              isSynthetic: true,
            },
          });
        }

        const existingAudit = await tx.systemAuditEvent.findFirst({
          where: {
            organizationId: tenant.id,
            action: "fixture.seeded",
            entityId: tenant.id,
          },
          select: { id: true },
        });
        if (!existingAudit) {
          await tx.systemAuditEvent.create({
            data: {
              organizationId: tenant.id,
              actorType: "SYSTEM",
              actorId: "prisma-seed",
              action: "fixture.seeded",
              entityType: "organization",
              entityId: tenant.id,
              metadata: {
                template: tenant.industryTemplate,
                workplaces: tenant.workplaces.length,
                employees: tenant.employees.length,
                devices: tenant.devices.length,
                synthetic: true,
              },
            },
          });
        }
      });

      console.log(
        `Seeded synthetic tenant: ${tenant.slug} (${tenant.workplaces.length} workplaces, ${tenant.employees.length} employees, ${tenant.devices.length} devices)`,
      );
    }

    console.log(
      `Seed complete: ${SYNTHETIC_USERS.length} synthetic users, ${SYNTHETIC_TENANTS.length} synthetic tenants.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
