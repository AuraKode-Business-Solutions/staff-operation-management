-- Re-apply runtime DML grants idempotently after migrations (useful for CI or existing DBs).
-- Never grants DDL on `public` or BYPASSRLS to `app_runtime`.

REVOKE CREATE ON SCHEMA public FROM app_runtime;
GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;

-- Ensure pg-boss schema exists and grant restricted runtime DML access to queue objects.
-- `pg-boss` tables & queues are initialized by `pnpm worker:migrate` using MIGRATION_DATABASE_URL.
CREATE SCHEMA IF NOT EXISTS pgboss;
GRANT USAGE ON SCHEMA pgboss TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO app_runtime;
