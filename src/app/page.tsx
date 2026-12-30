import Link from "next/link";
import { checkReadiness, type ReadinessReport } from "@/modules/health/service";
import { cn } from "@/lib/utils";
import { getSessionContext } from "@/server/auth-context";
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
  let signedIn = false;

  try {
    readiness = await checkReadiness(getPrisma());
    const session = await getSessionContext();
    signedIn = Boolean(session);
  } catch {
    // Keep public landing resilient even if DB is temporarily starting.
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
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-4 py-12 sm:px-6">
      <header className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-primary text-sm font-bold text-white">
            SO
          </div>
          <span className="text-sm font-semibold text-slate-700">
            Staff Operations
          </span>
        </div>

        <h1 className="max-w-2xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          Simple schedules, attendance, leave, and kiosks for your team.
        </h1>
        <p className="max-w-2xl text-base text-slate-600">
          Set up branches, publish weekly shifts, let staff clock in from their
          phone or a shared tablet, and review leave with live team coverage.
        </p>

        <div className="flex flex-wrap gap-3 pt-2">
          {signedIn ? (
            <>
              <Link
                href="/home"
                className="inline-flex min-h-[46px] items-center rounded-lg bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95"
              >
                Open Home
              </Link>
              <Link
                href="/help"
                className="inline-flex min-h-[46px] items-center rounded-lg border border-outline-soft bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-surface-container"
              >
                How to use
              </Link>
            </>
          ) : (
            <>
              <Link
                href="/sign-in"
                className="inline-flex min-h-[46px] items-center rounded-lg bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95"
              >
                Sign in
              </Link>
              <Link
                href="/sign-up"
                className="inline-flex min-h-[46px] items-center rounded-lg border border-outline-soft bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-surface-container"
              >
                Create account
              </Link>
            </>
          )}
        </div>
      </header>

      <details className="mt-12 rounded-xl border border-outline-soft bg-white p-4 text-xs text-slate-600">
        <summary className="flex cursor-pointer items-center justify-between gap-2 font-semibold text-slate-800">
          <span>System status &amp; troubleshooting details</span>
          <StatusBadge
            tone={overallTone}
            label={
              readiness?.status === "ready"
                ? "All systems running"
                : readiness?.status === "degraded"
                  ? "Limited"
                  : "Checking"
            }
          />
        </summary>
        <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
          <div className="rounded-lg bg-surface-low p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">Database</span>
              <StatusBadge
                tone={dbOk ? "ok" : "err"}
                label={dbOk ? "Connected" : "Unreachable"}
              />
            </div>
            <p className="mt-1 text-slate-500">
              Response time:{" "}
              {readiness ? `${readiness.checks.database.latencyMs} ms` : "—"}
            </p>
          </div>
          <div className="rounded-lg bg-surface-low p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">Background jobs</span>
              <StatusBadge
                tone={workerOk ? "ok" : "warn"}
                label={workerOk ? "Running" : "Idle"}
              />
            </div>
            <p className="mt-1 text-slate-500">
              Latest check-in:{" "}
              {readiness?.checks.worker.latestHeartbeatAt ?? "Not recorded yet"}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 font-mono text-[11px]">
          <a href="/api/v1/health" className="text-brand-primary underline">
            /api/v1/health
          </a>
          <a href="/api/v1/ready" className="text-brand-primary underline">
            /api/v1/ready
          </a>
        </div>
      </details>
    </main>
  );
}
