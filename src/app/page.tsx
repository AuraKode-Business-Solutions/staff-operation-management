import { checkReadiness, type ReadinessReport } from "@/modules/health/service";
import { cn } from "@/lib/utils";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

function StatusBadge({
  tone,
  label,
}: {
  tone: "ok" | "warn" | "err";
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        tone === "ok" && "bg-[var(--ok-bg)] text-[var(--ok-text)]",
        tone === "warn" && "bg-[var(--warn-bg)] text-[var(--warn-text)]",
        tone === "err" && "bg-[var(--err-bg)] text-[var(--err-text)]",
      )}
    >
      {label}
    </span>
  );
}

export default async function HomePage() {
  let readiness: ReadinessReport | null = null;
  let loadError: string | null = null;

  try {
    readiness = await checkReadiness(getPrisma());
  } catch {
    loadError = "Unable to evaluate readiness checks (verify DATABASE_URL and PostgreSQL).";
  }

  const dbOk = readiness?.checks.database.ok ?? false;
  const workerOk = readiness?.checks.worker.ok ?? false;
  const overallTone =
    readiness?.status === "ready"
      ? "ok"
      : readiness?.status === "degraded"
        ? "warn"
        : "err";

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <header className="mb-8 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Staff Operations Platform
          </h1>
          <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
            Phase 1 Foundation
          </span>
          <StatusBadge
            tone={overallTone}
            label={readiness ? readiness.status.toUpperCase() : "UNAVAILABLE"}
          />
        </div>
        <p className="text-sm text-slate-600">
          Minimal status screen confirming the web runtime, PostgreSQL connection, and
          background worker heartbeat. Product workflows begin in Phase 2.
        </p>
      </header>

      {loadError && (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-red-200 bg-[var(--err-bg)] p-4 text-sm text-[var(--err-text)]"
        >
          {loadError}
        </div>
      )}

      <section
        aria-label="Foundation checks"
        className="mb-6 grid gap-4 sm:grid-cols-2"
      >
        <article className="rounded-lg border border-[var(--border)] bg-white p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-900">PostgreSQL Database</h2>
            <StatusBadge
              tone={dbOk ? "ok" : "err"}
              label={dbOk ? "Connected" : "Unreachable"}
            />
          </div>
          <p className="text-xs text-slate-600">
            Latency: {readiness ? `${readiness.checks.database.latencyMs} ms` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Role isolation enforced via RLS and transaction-local tenant context.
          </p>
        </article>

        <article className="rounded-lg border border-[var(--border)] bg-white p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-900">Background Worker</h2>
            <StatusBadge
              tone={workerOk ? "ok" : "warn"}
              label={workerOk ? "Active" : "No Recent Heartbeat"}
            />
          </div>
          <p className="text-xs text-slate-600">
            Last heartbeat:{" "}
            {readiness?.checks.worker.latestHeartbeatAt ?? "None recorded yet"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Separate Node.js process (`worker/index.ts`) using pg-boss.
          </p>
        </article>
      </section>

      <section
        aria-label="Diagnostic endpoints"
        className="mb-6 rounded-lg border border-[var(--border)] bg-white p-5"
      >
        <h2 className="mb-3 text-sm font-medium text-slate-900">
          Phase 1 Entry Points
        </h2>
        <ul className="space-y-2 text-sm text-slate-700">
          <li>
            <a
              href="/api/v1/health"
              className="font-mono text-xs text-[var(--accent)] underline underline-offset-2"
            >
              GET /api/v1/health
            </a>{" "}
            <span className="text-xs text-slate-500">— web liveness check</span>
          </li>
          <li>
            <a
              href="/api/v1/ready"
              className="font-mono text-xs text-[var(--accent)] underline underline-offset-2"
            >
              GET /api/v1/ready
            </a>{" "}
            <span className="text-xs text-slate-500">
              — database + worker heartbeat readiness
            </span>
          </li>
        </ul>
      </section>

      <section
        aria-label="Deferred phases"
        className="rounded-lg border border-[var(--border)] bg-white p-5"
      >
        <h2 className="mb-2 text-sm font-medium text-slate-900">
          Deferred to Later Phases
        </h2>
        <p className="text-xs leading-relaxed text-slate-600">
          Organization onboarding, Better Auth sessions and scoped permissions (Phase 2),
          workplaces and effective-dated policies (Phase 3), rosters and shifts (Phase 4),
          attendance and geofencing (Phase 5), breaks and overtime (Phase 6), leave (Phase 7),
          kiosk and offline sync (Phase 8), payroll and dues (Phases 9–10), field visits and
          expenses (Phases 11–12), and reporting (Phase 13) are intentionally deferred.
        </p>
      </section>
    </main>
  );
}
