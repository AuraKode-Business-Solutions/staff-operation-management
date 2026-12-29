/**
 * Phase 1 health & readiness domain module.
 * Keeps database readiness logic outside React components and route handlers.
 */

import type { PrismaClient } from "@prisma/client";

export interface HealthReport {
  status: "ok";
  service: "web";
  phase: 1;
  timestamp: string;
}

export interface ReadinessReport {
  status: "ready" | "degraded" | "unavailable";
  timestamp: string;
  checks: {
    database: {
      ok: boolean;
      latencyMs: number;
      error?: string;
    };
    worker: {
      ok: boolean;
      latestHeartbeatAt: string | null;
      workerId: string | null;
      ageSeconds: number | null;
      staleThresholdSeconds: number;
    };
  };
}

export function buildHealthReport(now = new Date()): HealthReport {
  return {
    status: "ok",
    service: "web",
    phase: 1,
    timestamp: now.toISOString(),
  };
}

export async function checkReadiness(
  prisma: PrismaClient,
  options: { now?: Date; staleThresholdSeconds?: number } = {},
): Promise<ReadinessReport> {
  const now = options.now ?? new Date();
  const staleThresholdSeconds = options.staleThresholdSeconds ?? 120;

  const dbStart = Date.now();
  let dbOk = false;
  let dbError: string | undefined;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch (err) {
    dbError =
      err instanceof Error ? "Database connectivity check failed." : "Unknown database error.";
  }
  const latencyMs = Date.now() - dbStart;

  let latestHeartbeatAt: string | null = null;
  let workerId: string | null = null;
  let ageSeconds: number | null = null;
  let workerOk = false;

  if (dbOk) {
    try {
      const latest = await prisma.workerHeartbeat.findFirst({
        orderBy: { recordedAt: "desc" },
        select: { recordedAt: true, workerId: true },
      });
      if (latest) {
        latestHeartbeatAt = latest.recordedAt.toISOString();
        workerId = latest.workerId;
        ageSeconds = Math.max(
          0,
          Math.floor((now.getTime() - latest.recordedAt.getTime()) / 1000),
        );
        workerOk = ageSeconds <= staleThresholdSeconds;
      }
    } catch {
      workerOk = false;
    }
  }

  const status: ReadinessReport["status"] = !dbOk
    ? "unavailable"
    : workerOk
      ? "ready"
      : "degraded";

  return {
    status,
    timestamp: now.toISOString(),
    checks: {
      database: {
        ok: dbOk,
        latencyMs,
        ...(dbError ? { error: dbError } : {}),
      },
      worker: {
        ok: workerOk,
        latestHeartbeatAt,
        workerId,
        ageSeconds,
        staleThresholdSeconds,
      },
    },
  };
}
