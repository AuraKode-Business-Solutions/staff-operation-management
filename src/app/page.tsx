import Link from "next/link";
import { checkReadiness, type ReadinessReport } from "@/modules/health/service";
import { StatusTag } from "@/components/editorial-ui";
import {
  IconCalendar,
  IconClock,
  IconInbox,
  IconSun,
  IconTablet,
  IconUsers,
} from "@/components/icons";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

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

  const features = [
    {
      Icon: IconCalendar,
      title: "Weekly rosters",
      desc: "Plan shifts, overnight work dates, holidays, and swaps with live coverage notices.",
    },
    {
      Icon: IconClock,
      title: "Attendance & breaks",
      desc: "GPS check-ins, fixed lunch or break punches, late flags, and clear daily totals.",
    },
    {
      Icon: IconSun,
      title: "Leave & coverage",
      desc: "Full and half-day leave requests with live balance ledgers and short-staffed checks.",
    },
    {
      Icon: IconInbox,
      title: "Live manager inbox",
      desc: "Real-time notifications and unread badges across desktop and mobile without reloading.",
    },
    {
      Icon: IconTablet,
      title: "Shared branch kiosks",
      desc: "PIN and badge check-ins on a counter tablet with offline queueing and safe sync.",
    },
    {
      Icon: IconUsers,
      title: "Multi-branch access",
      desc: "Keep owners, admins, branch managers, and employees scoped to their exact locations.",
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--canvas-bg)] text-[var(--text-primary)] flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-[64px] w-full max-w-[1280px] items-center justify-between gap-4 px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#6366F1] to-[#4338CA] text-xs font-bold text-white shadow-[0_4px_12px_-4px_rgba(79,70,229,0.55)]">
              SO
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              Staff Operations
            </span>
          </Link>

          <div className="flex items-center gap-2.5">
            {signedIn ? (
              <>
                <Link
                  href="/help"
                  className="hidden sm:inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                >
                  How to use
                </Link>
                <Link
                  href="/home"
                  className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_2px_8px_rgba(79,70,229,0.28)]"
                >
                  Open Home →
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                >
                  Sign in
                </Link>
                <Link
                  href="/sign-up"
                  className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_2px_8px_rgba(79,70,229,0.28)]"
                >
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-5 py-10 sm:px-8 sm:py-14 space-y-10">
        {/* Executive Indigo Hero Banner */}
        <section className="keka-focal rounded-[18px] p-7 sm:p-11 lg:p-14 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center overflow-hidden relative">
          <div className="lg:col-span-8 space-y-5">
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-300/35 bg-indigo-400/20 px-3 py-1 text-[11.5px] font-semibold text-indigo-100">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-emerald-400"
              />
              Multi-branch workforce operations
            </span>
            <h1 className="text-[32px] sm:text-[42px] font-bold leading-[1.1] tracking-[-0.03em] text-white">
              Simple schedules, attendance, leave, and kiosks for your team.
            </h1>
            <p className="max-w-2xl text-[15px] sm:text-[16px] leading-relaxed text-indigo-100">
              Set up branches, publish weekly shifts, let staff clock in from
              their phone or a shared tablet, and review requests live with
              branch coverage right beside every decision.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              {signedIn ? (
                <>
                  <Link
                    href="/home"
                    className="inline-flex min-h-[44px] items-center rounded-[9px] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E1B4B] hover:bg-indigo-50 transition-colors"
                  >
                    Open Home
                  </Link>
                  <Link
                    href="/help"
                    className="inline-flex min-h-[44px] items-center rounded-[9px] border border-white/25 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors"
                  >
                    How to use
                  </Link>
                </>
              ) : (
                <>
                  <Link
                    href="/sign-in"
                    className="inline-flex min-h-[44px] items-center rounded-[9px] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E1B4B] hover:bg-indigo-50 transition-colors"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/sign-up"
                    className="inline-flex min-h-[44px] items-center rounded-[9px] border border-white/25 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors"
                  >
                    Create account
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 rounded-[14px] border border-white/15 bg-white/10 p-5 space-y-3 backdrop-blur-sm">
            <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-indigo-200">
              Live system status
            </p>
            <div className="flex items-center justify-between text-sm">
              <span className="text-indigo-100">Database</span>
              <StatusTag tone={dbOk ? "ok" : "err"} dot>
                {dbOk ? "Connected" : "Unreachable"}
              </StatusTag>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-indigo-100">Background jobs</span>
              <StatusTag tone={workerOk ? "ok" : "warn"} dot>
                {workerOk ? "Running" : "Idle"}
              </StatusTag>
            </div>
            <div className="border-t border-white/15 pt-3 flex items-center justify-between text-xs text-indigo-200 tnum">
              <span>Response time</span>
              <span>
                {readiness ? `${readiness.checks.database.latencyMs} ms` : "—"}
              </span>
            </div>
          </div>
        </section>

        {/* Feature Grid */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ Icon, title, desc }) => (
            <article key={title} className="keka-card p-5 space-y-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon size={18} />
              </span>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                {title}
              </h2>
              <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {desc}
              </p>
            </article>
          ))}
        </section>

        {/* Collapsible System Diagnostics */}
        <details className="keka-card p-4 text-xs text-[var(--text-secondary)]">
          <summary className="flex cursor-pointer items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
            <span>System status &amp; troubleshooting details</span>
            <StatusTag tone={overallTone} dot>
              {readiness?.status === "ready"
                ? "All systems running"
                : readiness?.status === "degraded"
                  ? "Limited"
                  : "Checking"}
            </StatusTag>
          </summary>
          <div className="mt-3 grid gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
            <div className="rounded-[9px] bg-[var(--surface-subtle)] p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Database
                </span>
                <StatusTag tone={dbOk ? "ok" : "err"}>
                  {dbOk ? "Connected" : "Unreachable"}
                </StatusTag>
              </div>
              <p className="mt-1 text-[var(--text-muted)] tnum">
                Response time:{" "}
                {readiness ? `${readiness.checks.database.latencyMs} ms` : "—"}
              </p>
            </div>
            <div className="rounded-[9px] bg-[var(--surface-subtle)] p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Background jobs
                </span>
                <StatusTag tone={workerOk ? "ok" : "warn"}>
                  {workerOk ? "Running" : "Idle"}
                </StatusTag>
              </div>
              <p className="mt-1 text-[var(--text-muted)] tnum">
                Latest check-in:{" "}
                {readiness?.checks.worker.latestHeartbeatAt ?? "Not recorded yet"}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-4 font-mono text-[11px]">
            <a href="/api/v1/health" className="text-[var(--accent)] underline">
              /api/v1/health
            </a>
            <a href="/api/v1/ready" className="text-[var(--accent)] underline">
              /api/v1/ready
            </a>
          </div>
        </details>
      </main>
    </div>
  );
}
