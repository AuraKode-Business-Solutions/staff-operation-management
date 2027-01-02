/**
 * Validated runtime environment configuration.
 * Parses lazily so build-time static analysis does not fail when DB env vars are absent.
 */

import { z } from "zod";

const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  APP_ENV: z.string().optional(),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection URL."),
  MIGRATION_DATABASE_URL: z.string().url().optional(),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  WORKER_ID: z.string().min(1).default("worker-local-01"),
  WORKER_HEARTBEAT_INTERVAL_SECONDS: z.coerce
    .number()
    .int()
    .min(5)
    .max(3600)
    .default(30),
  PGBOSS_SCHEMA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]*$/, "PGBOSS_SCHEMA must be a valid SQL identifier.")
    .default("pgboss"),
  ALLOW_SYNTHETIC_FIXTURES: z.enum(["true", "false"]).optional(),
  BETTER_AUTH_SECRET: z.string().min(16).optional(),
  BETTER_AUTH_URL: z.string().url().optional(),
  // Optional approved remote-access origins/hosts (all default to empty; localhost stays enabled).
  ALLOWED_DEV_ORIGINS: z.string().optional(),
  ALLOWED_TRUSTED_ORIGINS: z.string().optional(),
  ALLOWED_CORS_ORIGINS: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function parseEnv(input: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}

export function getEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
