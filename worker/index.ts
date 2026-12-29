/**
 * Separate long-running Node.js worker entry point (pg-boss + PostgreSQL).
 *
 * Usage:
 *   pnpm worker:dev          (development with tsx)
 *   pnpm build:worker        (compile to dist-worker/)
 *   pnpm worker              (run compiled worker)
 */

import "dotenv/config";
import PgBoss from "pg-boss";
import { PrismaClient } from "@prisma/client";
import { PHASE1_WORKER_JOBS } from "../src/modules/shared/vocabulary";
import { getEnv } from "../src/server/env";
import { createLogger } from "../src/server/logger";
import { recordHeartbeat, type HeartbeatPayload } from "./jobs/heartbeat";

async function startWorker(): Promise<void> {
  const env = getEnv();
  const logger = createLogger("worker", env.LOG_LEVEL);
  const prisma = new PrismaClient();

  const boss = new PgBoss({
    connectionString: env.DATABASE_URL,
    schema: env.PGBOSS_SCHEMA,
    // Schema & initial queues are created via `pnpm worker:migrate` using migration credentials
    // so the runtime worker operates under a restricted role without database-level CREATE.
    migrate: false,
  });

  boss.on("error", (err) => {
    logger.error("pg-boss error", {
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  });

  logger.info("Starting worker process", {
    workerId: env.WORKER_ID,
    schema: env.PGBOSS_SCHEMA,
    heartbeatIntervalSeconds: env.WORKER_HEARTBEAT_INTERVAL_SECONDS,
  });

  await boss.start();

  await boss.work<HeartbeatPayload>(
    PHASE1_WORKER_JOBS.heartbeat,
    { batchSize: 1 },
    async (jobs) => {
      for (const job of jobs) {
        const result = await recordHeartbeat(prisma, env.WORKER_ID, job.data);
        logger.info("Processed heartbeat job", {
          jobId: job.id,
          heartbeatId: result.heartbeatId,
          source: job.data.source,
        });
      }
    },
  );

  // Enqueue an immediate startup heartbeat so readiness verifies quickly.
  await boss.send(PHASE1_WORKER_JOBS.heartbeat, {
    source: "startup",
    enqueuedAt: new Date().toISOString(),
  } satisfies HeartbeatPayload);

  // Schedule recurring heartbeats using an in-process timer backed by pg-boss queue.
  const intervalMs = env.WORKER_HEARTBEAT_INTERVAL_SECONDS * 1000;
  const timer = setInterval(() => {
    void boss
      .send(PHASE1_WORKER_JOBS.heartbeat, {
        source: "schedule",
        enqueuedAt: new Date().toISOString(),
      } satisfies HeartbeatPayload)
      .catch((err: unknown) => {
        logger.error("Failed to enqueue scheduled heartbeat", {
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      });
  }, intervalMs);

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Worker shutting down", { signal });
    clearInterval(timer);
    await boss.stop({ graceful: true, timeout: 10_000 });
    await prisma.$disconnect();
    logger.info("Worker stopped cleanly");
    process.exit(0);
  }

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

startWorker().catch((err: unknown) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      service: "worker",
      msg: "Fatal worker startup failure",
      errorMessage: err instanceof Error ? err.message : String(err),
    }),
  );
  process.exit(1);
});
