/**
 * Phase 8 POS Attendance Adapter service:
 *   - Admin device & employee mappings + sandbox API key issuance
 *   - External webhook/batch ingestion authenticated via `x-pos-api-key`
 *   - Strict duplicate suppression (`DUPLICATE`), invalid mapping rejection (`REJECTED`),
 *     and real AttendancePunchEvent + Session + DailyRecord creation.
 */

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { assertPermission, type ActorScope } from "../auth/permissions";
import { generateOpaqueToken, sha256Hex } from "../kiosk/crypto";
import { recordDeviceAttendancePunchTx } from "../kiosk/service";
import { requireCapability } from "../organizations/capabilities";
import { getPosAdapter } from "./adapter";

export const upsertPosDeviceMappingSchema = z.object({
  provider: z.string().trim().min(2).max(40).default("SANDBOX_POS"),
  externalDeviceId: z.string().trim().min(2).max(80),
  workplaceId: z.string().uuid(),
  deviceId: z.string().uuid().optional().nullable(),
});

export const upsertPosEmployeeMappingSchema = z.object({
  provider: z.string().trim().min(2).max(40).default("SANDBOX_POS"),
  externalEmployeeId: z.string().trim().min(1).max(80),
  employeeId: z.string().uuid(),
});

export async function listPosConfigForActor(
  prisma: PrismaClient,
  actor: ActorScope,
) {
  assertPermission(actor.role, "kiosk:manage");
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [deviceMappings, employeeMappings, recentEvents] = await Promise.all([
      tx.posIntegrationMapping.findMany({
        where: {
          organizationId: actor.organizationId,
          ...(actor.role === "MANAGER" && actor.workplaceId
            ? { workplaceId: actor.workplaceId }
            : {}),
        },
        include: {
          workplace: { select: { id: true, name: true, code: true } },
          device: { select: { id: true, deviceCode: true, label: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      tx.posEmployeeMapping.findMany({
        where: { organizationId: actor.organizationId },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      tx.posSyncEvent.findMany({
        where: { organizationId: actor.organizationId },
        orderBy: { receivedAtUtc: "desc" },
        take: 30,
      }),
    ]);

    return {
      deviceMappings: deviceMappings.map((d) => ({
        id: d.id,
        provider: d.provider,
        externalDeviceId: d.externalDeviceId,
        workplaceId: d.workplaceId,
        workplaceName: d.workplace.name,
        deviceLabel: d.device?.label ?? null,
        isActive: d.isActive,
      })),
      employeeMappings: employeeMappings.map((e) => ({
        id: e.id,
        provider: e.provider,
        externalEmployeeId: e.externalEmployeeId,
        employeeId: e.employeeId,
        employeeCode: e.employee.employeeCode,
        employeeName: e.employee.fullName,
      })),
      recentEvents: recentEvents.map((ev) => ({
        id: ev.id,
        provider: ev.provider,
        externalEventId: ev.externalEventId,
        externalDeviceId: ev.externalDeviceId,
        externalEmployeeId: ev.externalEmployeeId,
        direction: ev.direction,
        capturedAtUtc: ev.capturedAtUtc.toISOString(),
        receivedAtUtc: ev.receivedAtUtc.toISOString(),
        status: ev.status,
        errorReason: ev.errorReason,
        punchEventId: ev.punchEventId,
      })),
    };
  });
}

export async function createPosDeviceMapping(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof upsertPosDeviceMappingSchema>,
) {
  assertPermission(actor.role, "kiosk:manage");
  const data = upsertPosDeviceMappingSchema.parse(input);
  if (actor.role === "MANAGER" && actor.workplaceId !== data.workplaceId) {
    throw new AppError(
      "FORBIDDEN",
      "Branch managers can only map POS registers in their assigned branch.",
    );
  }
  const apiKey = generateOpaqueToken("pos");
  const apiKeyHash = sha256Hex(`pos:${apiKey}`);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.posIntegrationMapping.findUnique({
      where: {
        organizationId_provider_externalDeviceId: {
          organizationId: actor.organizationId,
          provider: data.provider,
          externalDeviceId: data.externalDeviceId,
        },
      },
    });
    if (existing) {
      await tx.deviceSecretRoute.deleteMany({
        where: {
          organizationId: actor.organizationId,
          targetId: existing.id,
          purpose: "POS_API_KEY",
        },
      });
    }

    const mapping = await tx.posIntegrationMapping.upsert({
      where: {
        organizationId_provider_externalDeviceId: {
          organizationId: actor.organizationId,
          provider: data.provider,
          externalDeviceId: data.externalDeviceId,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        provider: data.provider,
        externalDeviceId: data.externalDeviceId,
        workplaceId: data.workplaceId,
        deviceId: data.deviceId ?? null,
        apiKeyHash,
        isActive: true,
      },
      update: {
        workplaceId: data.workplaceId,
        deviceId: data.deviceId ?? null,
        apiKeyHash,
        isActive: true,
      },
    });

    await tx.deviceSecretRoute.create({
      data: {
        id: randomUUID(),
        secretHash: apiKeyHash,
        purpose: "POS_API_KEY",
        organizationId: actor.organizationId,
        targetId: mapping.id,
      },
    });

    return { mapping, apiKey };
  });
}

export async function createPosEmployeeMapping(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof upsertPosEmployeeMappingSchema>,
) {
  assertPermission(actor.role, "kiosk:manage");
  const data = upsertPosEmployeeMappingSchema.parse(input);
  return withTenantContext(prisma, actor.organizationId, (tx) =>
    tx.posEmployeeMapping.upsert({
      where: {
        organizationId_provider_externalEmployeeId: {
          organizationId: actor.organizationId,
          provider: data.provider,
          externalEmployeeId: data.externalEmployeeId,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        provider: data.provider,
        externalEmployeeId: data.externalEmployeeId,
        employeeId: data.employeeId,
      },
      update: { employeeId: data.employeeId },
    }),
  );
}

/**
 * Ingests a POS batch authenticated by `x-pos-api-key` via `device_secret_routes`.
 */
export async function ingestPosAttendanceBatch(
  prisma: PrismaClient,
  apiKey: string,
  rawBody: unknown,
  provider = "SANDBOX_POS",
  correlationId?: string,
) {
  const keyHash = sha256Hex(`pos:${apiKey.trim()}`);
  const route = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.device_secret_hash', ${keyHash}, true)`;
    return tx.deviceSecretRoute.findUnique({ where: { secretHash: keyHash } });
  });
  if (!route || route.purpose !== "POS_API_KEY") {
    throw new AppError("UNAUTHORIZED", "Invalid POS adapter API key.");
  }

  await requireCapability(
    prisma,
    route.organizationId,
    "kiosk",
    "ingest POS attendance events",
  );

  const adapter = getPosAdapter(provider);
  const events = adapter.parseBatch(rawBody);
  const receivedAtUtc = new Date();

  return withTenantContext(prisma, route.organizationId, async (tx) => {
    const results = [];
    for (const ev of events) {
      // 1. Duplicate delivery suppression
      const existingSync = await tx.posSyncEvent.findUnique({
        where: {
          organizationId_provider_externalEventId: {
            organizationId: route.organizationId,
            provider: ev.provider,
            externalEventId: ev.externalEventId,
          },
        },
      });
      if (existingSync) {
        results.push({
          externalEventId: ev.externalEventId,
          status: "DUPLICATE" as const,
          punchEventId: existingSync.punchEventId,
          reason: "Event already processed earlier (duplicate ignored).",
        });
        continue;
      }

      // 2. Device mapping check
      const devMap = await tx.posIntegrationMapping.findUnique({
        where: {
          organizationId_provider_externalDeviceId: {
            organizationId: route.organizationId,
            provider: ev.provider,
            externalDeviceId: ev.externalDeviceId,
          },
        },
        include: { workplace: { select: { id: true, name: true, timezone: true } } },
      });
      if (!devMap || !devMap.isActive) {
        await tx.posSyncEvent.create({
          data: {
            id: randomUUID(),
            organizationId: route.organizationId,
            provider: ev.provider,
            externalEventId: ev.externalEventId,
            externalDeviceId: ev.externalDeviceId,
            externalEmployeeId: ev.externalEmployeeId,
            direction: ev.direction,
            capturedAtUtc: ev.capturedAtUtc,
            receivedAtUtc,
            status: "REJECTED",
            errorReason: `Unmapped or inactive POS register "${ev.externalDeviceId}".`,
            payload: ev.rawPayload as Prisma.InputJsonValue,
          },
        });
        results.push({
          externalEventId: ev.externalEventId,
          status: "REJECTED" as const,
          reason: `Unmapped or inactive POS register "${ev.externalDeviceId}".`,
        });
        continue;
      }

      // 3. Employee mapping check
      const empMap = await tx.posEmployeeMapping.findUnique({
        where: {
          organizationId_provider_externalEmployeeId: {
            organizationId: route.organizationId,
            provider: ev.provider,
            externalEmployeeId: ev.externalEmployeeId,
          },
        },
      });
      if (!empMap) {
        await tx.posSyncEvent.create({
          data: {
            id: randomUUID(),
            organizationId: route.organizationId,
            provider: ev.provider,
            externalEventId: ev.externalEventId,
            externalDeviceId: ev.externalDeviceId,
            externalEmployeeId: ev.externalEmployeeId,
            direction: ev.direction,
            capturedAtUtc: ev.capturedAtUtc,
            receivedAtUtc,
            status: "REJECTED",
            errorReason: `Unmapped POS employee "${ev.externalEmployeeId}".`,
            payload: ev.rawPayload as Prisma.InputJsonValue,
          },
        });
        results.push({
          externalEventId: ev.externalEventId,
          status: "REJECTED" as const,
          reason: `Unmapped POS employee "${ev.externalEmployeeId}".`,
        });
        continue;
      }

      // 4. Write real attendance punch event + session + daily record
      const punch = await recordDeviceAttendancePunchTx(prisma, tx, {
        organizationId: route.organizationId,
        workplaceId: devMap.workplaceId,
        workplaceName: devMap.workplace.name,
        timezone: devMap.workplace.timezone,
        employeeId: empMap.employeeId,
        deviceId: devMap.deviceId,
        clientEventId: `pos:${ev.provider}:${ev.externalEventId}`,
        direction: ev.direction,
        capturedAtUtc: ev.capturedAtUtc,
        receivedAtUtc,
        sourceChannel: "POS_ADAPTER",
        externalRef: ev.externalEventId,
        correlationId,
      });

      const finalStatus =
        punch.syncStatus === "NEEDS_REVIEW" ? "NEEDS_REVIEW" : "PROCESSED";
      await tx.posSyncEvent.create({
        data: {
          id: randomUUID(),
          organizationId: route.organizationId,
          provider: ev.provider,
          externalEventId: ev.externalEventId,
          externalDeviceId: ev.externalDeviceId,
          externalEmployeeId: ev.externalEmployeeId,
          direction: ev.direction,
          capturedAtUtc: ev.capturedAtUtc,
          receivedAtUtc,
          status: finalStatus,
          errorReason: finalStatus === "NEEDS_REVIEW" ? punch.reason : null,
          punchEventId: punch.event.id,
          payload: ev.rawPayload as Prisma.InputJsonValue,
        },
      });

      results.push({
        externalEventId: ev.externalEventId,
        status: finalStatus,
        punchEventId: punch.event.id,
        reason: punch.reason,
      });
    }

    return { provider, receivedAtUtc: receivedAtUtc.toISOString(), results };
  });
}
