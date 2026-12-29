/**
 * Phase 1 heartbeat job handler.
 * Proves pg-boss enqueue -> worker consume -> PostgreSQL persistence works end-to-end.
 */

import type { PrismaClient } from "@prisma/client";
import { PHASE1_WORKER_JOBS } from "../../src/modules/shared/vocabulary";

export interface HeartbeatPayload {
  source: "schedule" | "manual" | "startup";
  enqueuedAt: string;
}

export interface HeartbeatResult {
  heartbeatId: string;
  recordedAt: string;
}

export async function recordHeartbeat(
  prisma: PrismaClient,
  workerId: string,
  payload: HeartbeatPayload,
): Promise<HeartbeatResult> {
  const row = await prisma.workerHeartbeat.create({
    data: {
      workerId,
      jobName: PHASE1_WORKER_JOBS.heartbeat,
      status: "ok",
      payload: {
        source: payload.source,
        enqueuedAt: payload.enqueuedAt,
      },
    },
    select: {
      id: true,
      recordedAt: true,
    },
  });

  return {
    heartbeatId: row.id,
    recordedAt: row.recordedAt.toISOString(),
  };
}
