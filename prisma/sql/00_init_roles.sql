-- Local development PostgreSQL role initialization.
-- Executed automatically by Docker Compose on first container start,
-- or manually via psql against a fresh local database.
--
-- Security separation:
--   app_migrator : Owns application schema & tables in `public`; used ONLY for migrations.
--   app_runtime  : Restricted runtime role (NOBYPASSRLS, no DDL in `public`); used by web & worker.
--   pgboss       : Dedicated schema for pg-boss queue tables, isolated from tenant business tables.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_migrator') THEN
    CREATE ROLE app_migrator LOGIN PASSWORD 'app_migrator_local'
      NOSUPERUSER CREATEDB NOCREATEROLE INHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime LOGIN PASSWORD 'app_runtime_local'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT;
  END IF;
END
$$;

-- Restrict public schema DDL strictly to app_migrator (revokes default CREATE from PUBLIC).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app_migrator;
GRANT USAGE ON SCHEMA public TO app_runtime;

-- Allow runtime access to future tables/sequences created by app_migrator in `public`.
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- Allow app_migrator to run `CREATE SCHEMA IF NOT EXISTS` inside this database (required by pg-boss init).
-- app_runtime intentionally receives NO CREATE privilege on the database or any schema.
DO $$
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO app_migrator', current_database());
END
$$;

-- Dedicated schema for pg-boss job queue (keeps queue DDL isolated from `public` business tables).
-- Tables and initial queues are created by `pnpm worker:migrate` using `app_migrator`.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION app_migrator;
GRANT USAGE ON SCHEMA pgboss TO app_runtime;
GRANT USAGE, CREATE ON SCHEMA pgboss TO app_migrator;

ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA pgboss
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA pgboss
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA pgboss
  GRANT EXECUTE ON FUNCTIONS TO app_runtime;
