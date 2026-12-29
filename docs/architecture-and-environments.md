# Architecture and Environments

## 1. Repository Structure

Single TypeScript repository managed with `pnpm`:

```text
├── src/
│   ├── app/                  # Next.js App Router UI, layouts, versioned REST API (/api/v1/*)
│   ├── modules/              # Domain modules (business logic outside React, routes, and jobs)
│   │   ├── shared/           # Canonical vocabulary, enums, money/rounding helpers
│   │   └── health/           # Phase 1 foundation status & readiness logic
│   └── server/               # Shared infrastructure (env validation, Prisma db, tenant RLS, logger, errors)
├── worker/                   # Separate long-running Node.js process (pg-boss job runner)
│   ├── index.ts              # Worker entry point & graceful shutdown (migrate: false)
│   ├── migrate-queue.ts      # One-shot pg-boss schema & queue initializer (migrator role)
│   └── jobs/                 # Registered background job handlers (Phase 1: heartbeat)
├── prisma/
│   ├── schema.prisma         # Prisma schema (Phase 1 foundation tables)
│   ├── migrations/           # Checked-in SQL migrations (composite FKs, checks, indexes, RLS)
│   ├── sql/                  # Role bootstrap SQL (app_migrator vs app_runtime)
│   └── seed.ts               # Guarded synthetic fixture seeder (blocked in production)
├── fixtures/                 # Deterministic synthetic fixture datasets (never imported by prod code)
│   └── synthetic-tenants.ts  # Office, Retailer, Distributor + owner/manager/employee/kiosk accounts
├── tests/
│   ├── unit/                 # Pure domain & infrastructure unit tests (Vitest)
│   ├── integration/          # Real PostgreSQL + RLS + worker integration tests (Vitest)
│   └── e2e/                  # Playwright smoke tests against running web app
├── docs/                     # Product spec, calculation vocabulary, architecture, fixtures & deferred scenarios
├── docker-compose.yml        # Local PostgreSQL service with role initialization
├── .github/workflows/ci.yml  # CI pipeline (lint, typecheck, unit, db migrate+integration, build, e2e)
├── .env.example              # Local development environment template
└── .env.staging.example      # Staging environment template (placeholders only)
```

---

## 2. Dual Entry Points (Web + Worker)

The application deploys as **two separate processes** from the same codebase and database schema:

1. **Web process (`src/app`)**: Serves responsive App Router UI and versioned REST route handlers (`/api/v1/*`). Built via `pnpm build` and served via `pnpm start` (or `pnpm dev` locally).
2. **Worker process (`worker/index.ts`)**: Long-running Node.js process using `pg-boss` backed by PostgreSQL (`pgboss` schema, `migrate: false`). Queue tables and initial queues are provisioned by `pnpm worker:migrate` using `MIGRATION_DATABASE_URL` so the runtime worker operates under the restricted `app_runtime` role without DDL privileges. Compiled via `pnpm build:worker` (`tsc -p tsconfig.worker.json`) and started via `pnpm worker` (dev via `pnpm worker:dev`).

In Phase 1, the worker runs a periodic/on-demand `system.heartbeat` job that writes to `worker_heartbeats`, proving end-to-end PostgreSQL job queueing, execution, and persistence. The `/api/v1/ready` endpoint reports both database connectivity and the latest recorded worker heartbeat (without making web readiness crash if the worker is intentionally stopped in isolated checks; status distinguishes `ready` vs `degraded`).

---

## 3. Database Roles and Row-Level Security (RLS)

Two database roles separate schema administration from runtime execution:

| Role | Environment Variable | Privileges | RLS |
|---|---|---|---|
| **Migration role** (`app_migrator` or local postgres admin) | `MIGRATION_DATABASE_URL` | DDL (`CREATE`, `ALTER`, `DROP`), runs `prisma migrate deploy`, owns tables | Bypasses or owns tables |
| **Runtime role** (`app_runtime`) | `DATABASE_URL` | DML only (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) on `public` + `pgboss` access | **`NOBYPASSRLS`** — strictly enforced |

### How tenant context flows
`src/server/tenant.ts` provides `withTenantContext(prisma, organizationId, fn)`:
1. Opens a Prisma interactive transaction.
2. Executes `SELECT set_config('app.current_organization_id', $1, true)` (transaction-local only; automatically cleared on commit/rollback—safe with connection pooling).
3. Validates `organizationId` is non-empty before issuing any query.
4. All tenant-owned tables use `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` with policies checking `NULLIF(current_setting('app.current_organization_id', true), '')`. If tenant context is unset, queries return **0 rows** and inserts/updates are **rejected**.

Note: `organizations`, `organization_capabilities`, `workplaces`, `departments`, `organization_memberships`, `employees`, `device_registrations`, and `system_audit_events` all carry RLS policies in Phase 1.

---

## 4. Environment Separation

| Aspect | Local Dev | Staging | Production |
|---|---|---|---|
| Env template | `.env.example` | `.env.staging.example` | Managed secret store (never committed) |
| Database | Local PostgreSQL 16+ (`localhost:5432`, e.g. Homebrew `postgresql@18`; Docker Compose optional) | Dedicated managed staging PostgreSQL | Dedicated managed production PostgreSQL |
| Object storage | Deferred (Phase 12); local stub/MinIO later | Dedicated private S3-compatible bucket | Dedicated private S3-compatible bucket |
| Synthetic fixtures | Allowed (`ALLOW_SYNTHETIC_FIXTURES=true`) | Allowed only on explicit opt-in with non-prod flag | **Hard blocked** (`NODE_ENV=production` or flag unset throws immediately) |
| MFA for privileged users | Not required locally | Recommended for test verification | **Required** (enforced from Phase 2) |
| Secrets | Local non-sensitive defaults in `.env.example` | Placeholder strings in `.env.staging.example` | Rotated secrets via deployment platform |

---

## 5. Planned Container Deployment Topology

When moving beyond local testing (staging/production):
- Build a single multi-stage container artifact containing both `.next/` web build and `dist-worker/` worker build.
- Run two services side-by-side sharing the same image tag:
  - `web`: `pnpm start` (exposed behind HTTPS terminator—required for browser Geolocation & PWA service worker in Phases 5/8).
  - `worker`: `pnpm worker` (no public HTTP port).
- Run `prisma migrate deploy` as a one-shot release step using `MIGRATION_DATABASE_URL` prior to starting new `web`/`worker` replicas.
- Both runtime services connect using `DATABASE_URL` (`app_runtime`).
