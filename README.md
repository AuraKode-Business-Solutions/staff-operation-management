# Staff Operations Platform

Multi-tenant Staff Operations Platform designed for offices, retail branches, warehouses, hospitality, service teams, and field sales organizations.

> **Current status:** **Phase 1 — Product specification and engineering foundation.**
> Product workflows (onboarding, authentication, policies, rosters, attendance, leave, kiosk/offline, payroll, field visits, reporting) are intentionally deferred to Phases 2–15 as defined in [Staff-Operations-Development-Plan.md](./Staff-Operations-Development-Plan.md).

## Documentation

- [Product Specification](./docs/product-spec.md) — roles, use cases, data ownership, error taxonomy, and phase dependencies
- [Calculation Vocabulary](./docs/calculation-vocabulary.md) — canonical definitions for late arrival, net working time, payable days, wages vs payments, rounding, and completed visits
- [Architecture & Environments](./docs/architecture-and-environments.md) — dual web/worker entry points, RLS & DB roles, staging vs production separation
- [Fixtures & Deferred Scenarios](./docs/fixtures-and-deferred-scenarios.md) — synthetic office/retail/distributor tenants, canonical test accounts, and future-phase scenario mapping

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0`
- **PostgreSQL 16+** installed locally on macOS (primary local path, e.g. Homebrew `postgresql@18` running on `localhost:5432`)

*(Docker Compose is optional; see [Optional: Docker Compose](#optional-docker-compose) below.)*

## Quick Start (Local PostgreSQL on macOS)

### 1. Install dependencies & configure environment

```bash
pnpm install
cp .env.example .env
```

### 2. Verify local PostgreSQL and check existing databases & roles

Check that your local PostgreSQL instance is running and inspect existing databases and role names before creating anything:

```bash
brew services list
pg_isready -h localhost -p 5432
psql -h localhost -p 5432 -d postgres -c "\l" -c "\du"
```

If `postgresql@18` is not running yet, start it with:

```bash
brew services start postgresql@18
```

> **Note:** On Homebrew PostgreSQL with default `trust` authentication on `127.0.0.1/32` and `::1/128`, `psql -h localhost -p 5432 -d postgres` connects as your macOS superuser role without a password prompt. Do **not** modify or drop existing databases. Check `\du` to confirm `app_migrator` and `app_runtime` do not conflict with existing roles before running role initialization.

### 3. Create the dedicated project database & initialize roles

Create the dedicated `staff_ops` development database (leaves all existing databases untouched) and run the idempotent role setup script:

```bash
createdb -h localhost -p 5432 staff_ops
psql -h localhost -p 5432 -d staff_ops -f prisma/sql/00_init_roles.sql
```

This configures two separate roles inside `staff_ops`:
- `app_migrator` — owns `public` and `pgboss` schema objects; used **only** for migrations and queue setup (`MIGRATION_DATABASE_URL`)
- `app_runtime` — restricted `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS` role with no `CREATE` privilege on the database or schemas; used by the web app and worker (`DATABASE_URL`)

*(If `app_migrator` or `app_runtime` already exist on your server, `00_init_roles.sql` leaves them in place without overwriting them—verify their privileges match via `\du`.)*

### 4. Apply migrations, initialize queue schema, grant runtime DML, and seed

```bash
# Run checked-in Prisma SQL migrations using migration credentials (NOT runtime credentials)
DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/staff_ops?schema=public" pnpm db:migrate

# Confirm migration status
DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/staff_ops?schema=public" pnpm db:migrate:status

# Generate Prisma Client
pnpm db:generate

# Initialize pg-boss queue schema and initial queue using MIGRATION_DATABASE_URL
pnpm worker:migrate

# Apply restricted runtime DML grants on `public` and `pgboss` (safe to re-run)
psql -h localhost -p 5432 -d staff_ops -f prisma/sql/01_grant_runtime.sql

# Seed synthetic fixtures using the restricted runtime role
# (guarded: requires ALLOW_SYNTHETIC_FIXTURES=true and NODE_ENV!=production)
pnpm db:seed
```

### 5. Start the web app and worker (two separate processes)

Terminal 1 (Web):
```bash
pnpm dev
```

Terminal 2 (Worker):
```bash
pnpm worker:dev
```

Both processes read `DATABASE_URL` (`app_runtime`) from `.env`. Open `http://localhost:3000` to view the minimal foundation status screen, or check:
- `GET http://localhost:3000/api/v1/health` — web liveness check
- `GET http://localhost:3000/api/v1/ready` — database + worker heartbeat readiness

## Local Demo Database (`staff_ops_demo`)

Keep the populated Phase 5 demo separate from your `staff_ops` development database (`pnpm dev` continues using `.env` / `staff_ops`).

```bash
# One-time setup for the dedicated demo database
createdb -h localhost -p 5432 staff_ops_demo
psql -h localhost -p 5432 -d staff_ops_demo -f prisma/sql/00_init_roles.sql
DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/staff_ops_demo?schema=public" pnpm db:migrate
MIGRATION_DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/staff_ops_demo?schema=public" DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/staff_ops_demo?schema=public" pnpm worker:migrate
psql -h localhost -p 5432 -d staff_ops_demo -f prisma/sql/01_grant_runtime.sql

# Seed (safe to rerun) and refresh published demo schedules for today
DATABASE_URL="postgresql://app_runtime:app_runtime_local@localhost:5432/staff_ops_demo?schema=public" pnpm demo:seed
DATABASE_URL="postgresql://app_runtime:app_runtime_local@localhost:5432/staff_ops_demo?schema=public" pnpm demo:refresh

# Start the web app directly against staff_ops_demo (overrides .env DATABASE_URL)
pnpm demo:start
```

- `pnpm demo:seed` and `pnpm demo:refresh` verify via PostgreSQL that they are connected to `staff_ops_demo` and that all required tables and checked-in migrations are applied **before** writing any data. Pointing either command at `staff_ops` (or any other database) aborts cleanly without modifying records.
- `pnpm demo:seed` refuses to run when `NODE_ENV=production`.
- Generated local-only demo credentials are written to gitignored `.demo-credentials.local.md` (never committed or logged).

## Synthetic Fixtures

The seed loads three separate synthetic organizations using non-routable `.example.invalid` emails and zero committed credentials:

| Organization | Template | Key Fixtures |
|---|---|---|
| Northstar Office Systems | `OFFICE` | 1 office (`HQ-BLR`, 50 m geofence), owner, manager, employee |
| Crestline Retail Group | `RETAIL` | 2 branches (`STORE-IND`, `STORE-KOR`), branch-scoped manager, connected kiosk (`KIOSK-IND-01`), **disconnected kiosk (`KIOSK-KOR-01`)** |
| Meridian Distribution & Field | `WAREHOUSE_DISTRIBUTION` | Warehouse (`WH-PEENYA`), field territory (`TERR-SOUTH`), customer site (`CUST-METRO-01`), manager, warehouse operator, field sales rep |

Expected counts after seeding (stable across repeated `pnpm db:seed` runs):
- `user_accounts`: **11**
- `organizations`: **3**
- `workplaces`: **6** (Office: 1, Retail: 2, Distributor: 3)
- `departments`: **6** (2 per tenant)
- `organization_memberships`: **12** (Office: 3, Retail: 5 incl. dual-org admin, Distributor: 4)
- `employees`: **11** (Office: 3, Retail: 4, Distributor: 4)
- `device_registrations`: **3** (Retail: 2 incl. `KIOSK-KOR-01` `DISCONNECTED`, Distributor: 1)

> **Production safety:** `prisma/seed.ts` aborts immediately if `NODE_ENV=production` or `ALLOW_SYNTHETIC_FIXTURES !== "true"`. Application runtime code never imports from `fixtures/`.

## Verification Commands

```bash
pnpm db:validate        # Validate Prisma schema
pnpm lint               # ESLint across repository
pnpm typecheck          # TypeScript checks for web & worker
pnpm test               # Unit tests (Vitest)
pnpm test:integration   # Real PostgreSQL + RLS + worker heartbeat integration suite (uses DATABASE_URL)
pnpm build              # Production Next.js build
pnpm build:worker       # Compile standalone worker to dist-worker/
pnpm exec playwright install chromium   # One-time browser download for E2E
pnpm test:e2e           # Playwright smoke tests (starts built app if not already running)
pnpm ci                 # Run full non-DB local CI suite
```

## Production Build & Worker Execution

```bash
pnpm build
pnpm build:worker

# Run separately (in staging/production deploy as sibling containers):
pnpm start
pnpm worker
```

## Optional: Docker Compose

If you prefer containerized PostgreSQL instead of a local macOS installation:

```bash
docker compose up -d postgres   # or: docker-compose up -d postgres
```

Docker Compose initializes the same `staff_ops` database, `app_migrator` / `app_runtime` roles, and `pgboss` schema via `prisma/sql/00_init_roles.sql`. When running `01_grant_runtime.sql` against the Docker container, connect with `postgresql://postgres:postgres_local_admin@localhost:5432/staff_ops`.
