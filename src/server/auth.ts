/**
 * Better Auth server configuration with database-backed sessions on Prisma/PostgreSQL.
 *
 * Maps directly onto our existing `user_accounts` model plus `auth_sessions`,
 * `auth_accounts`, and `auth_verifications`.
 */

import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { parseAllowedOrigins } from "./cors";
import { getPrisma } from "./db";
import { getEnv } from "./env";

function createAuthInstance() {
  const env = getEnv();
  const baseURL = env.BETTER_AUTH_URL ?? env.APP_BASE_URL;
  const extraTrustedOrigins = parseAllowedOrigins(env.ALLOWED_TRUSTED_ORIGINS);
  const secret =
    env.BETTER_AUTH_SECRET ??
    (env.NODE_ENV === "production"
      ? (() => {
          throw new Error(
            "BETTER_AUTH_SECRET must be set when NODE_ENV=production.",
          );
        })()
      : "local-dev-only-better-auth-secret-change-in-production-32bytes");

  return betterAuth({
    appName: "Staff Operations Platform",
    baseURL,
    secret,
    trustedOrigins: [
      ...new Set([
        baseURL,
        "http://localhost:3000",
        "http://192.168.0.35:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3100",
        "http://127.0.0.1:3100",
        ...extraTrustedOrigins,
      ]),
    ],
    database: prismaAdapter(getPrisma(), {
      provider: "postgresql",
    }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 8,
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 120,
      customRules: {
        "/sign-up/email": { window: 60, max: 30 },
        "/sign-in/email": { window: 60, max: 30 },
      },
    },
    user: {
      modelName: "userAccount",
      fields: {
        name: "displayName",
      },
      additionalFields: {
        status: {
          type: "string",
          required: false,
          defaultValue: "ACTIVE",
          input: false,
        },
        isSynthetic: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      modelName: "authSession",
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24,
      additionalFields: {
        activeOrganizationId: {
          type: "string",
          required: false,
          input: false,
        },
      },
    },
    account: {
      modelName: "authAccount",
    },
    verification: {
      modelName: "authVerification",
    },
    advanced: {
      database: {
        generateId: () => randomUUID(),
      },
      cookiePrefix: "staff_ops",
      useSecureCookies: baseURL.startsWith("https://"),
    },
    plugins: [nextCookies()],
  });
}

const globalForAuth = globalThis as unknown as {
  betterAuthInstance?: ReturnType<typeof createAuthInstance>;
};

export function getAuth() {
  if (!globalForAuth.betterAuthInstance) {
    globalForAuth.betterAuthInstance = createAuthInstance();
  }
  return globalForAuth.betterAuthInstance;
}
