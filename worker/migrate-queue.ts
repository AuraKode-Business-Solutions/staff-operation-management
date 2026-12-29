/**
 * One-shot pg-boss queue schema initializer & queue setup.
 *
 * Executed with MIGRATION_DATABASE_URL (or DATABASE_URL when running in local single-role setup)
 * during migrations / CI / release, so the runtime worker (`worker/index.ts`) can run with
 * `migrate: false` and a strictly restricted `app_runtime` role (no CREATE on database or public).
 *
 * Usage:
 *   pnpm worker:migrate
 */

import "dotenv/config";
import PgBoss from "pg-boss";
import { PHASE1_WORKER_JOBS } from "../src/modules/shared/vocabulary";
import { getEnv } from "../src/server/env";
import { createLogger } from "../src/server/logger";

async function migrateQueue(): Promise<void> {
  const env = getEnv();
  const logger = createLogger("worker", env.LOG_LEVEL);
  const connectionString = env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL;

  const boss = new PgBoss({
    connectionString,
    schema: env.PGBOSS_SCHEMA,
    supervise: false,
    schedule: false,
    migrate: true,
  });

  boss.on("error", (err) => {
    logger.error("pg-boss migration error", {
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  });

  logger.info("Initializing pg-boss queue schema", {
    schema: env.PGBOSS_SCHEMA,
  });

  await boss.start();
  await boss.createQueue(PHASE1_WORKER_JOBS.heartbeat);
  await boss.stop({ graceful: true, timeout: 5_000 });

  logger.info("pg-boss queue schema ready", {
    schema: env.PGBOSS_SCHEMA,
    queues: [PHASE1_WORKER_JOBS.heartbeat],
  });
}

migrateQueue().catch((err: unknown) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      service: "worker",
      msg: "Failed to initialize pg-boss queue schema",
      errorMessage: err instanceof Error ? err.message : String(err),
    }),
  );
  process.exit(1);
});
