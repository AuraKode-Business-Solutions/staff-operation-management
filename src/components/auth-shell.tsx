import Link from "next/link";
import type { ReactNode } from "react";

export function AuthShell({
  eyebrow,
  title,
  subtitle,
  maxWidth = "md",
  children,
}: {
  eyebrow?: string;
  title: string;
  subtitle: string;
  maxWidth?: "md" | "lg";
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[var(--canvas-bg)]">
      {/* Left Executive Indigo Brand Panel (desktop) */}
      <aside className="hidden lg:flex lg:col-span-5 xl:col-span-5 flex-col justify-between p-10 xl:p-14 keka-rail text-white relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-[#6366F1]/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-[#4F46E5]/20 blur-3xl"
        />

        <div className="relative z-10">
          <Link href="/" className="inline-flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-[11px] bg-gradient-to-br from-[#6366F1] to-[#4338CA] text-sm font-bold text-white shadow-[0_6px_16px_-4px_rgba(79,70,229,0.65)]">
              SO
            </span>
            <span className="text-[16px] font-semibold tracking-[-0.015em] text-white">
              Staff Operations
            </span>
          </Link>
        </div>

        <div className="relative z-10 space-y-5 max-w-md">
          <h2 className="text-[30px] xl:text-[34px] font-bold leading-[1.14] tracking-[-0.03em] text-white">
            Run every branch, shift, and approval from one calm workspace.
          </h2>
          <p className="text-[15px] leading-relaxed text-[#C7D2FE]">
            Schedules, GPS check-ins, break tracking, leave coverage, shared
            branch kiosks, and live manager reviews built for everyday teams.
          </p>

          <ul className="space-y-2.5 pt-2 text-[13px] text-[#E0E7FF]">
            {[
              "Branch-scoped permissions with strict tenant isolation",
              "Real-time inbox updates & per-user unread tracking",
              "Phone-first attendance with offline-ready branch kiosks",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#818CF8]"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 text-xs text-[#A5B4FC]">
          Database-backed sessions · Role-aware navigation
        </p>
      </aside>

      {/* Right Form Surface */}
      <section className="lg:col-span-7 xl:col-span-7 flex flex-col justify-center items-center px-5 py-10 sm:px-8">
        <div
          className={`w-full ${maxWidth === "lg" ? "max-w-[540px]" : "max-w-[440px]"} space-y-5`}
        >
          {/* Mobile Brand Header */}
          <Link
            href="/"
            className="inline-flex lg:hidden items-center gap-2.5"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#6366F1] to-[#4338CA] text-xs font-bold text-white shadow-sm">
              SO
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              Staff Operations
            </span>
          </Link>

          <div className="keka-card p-6 sm:p-8 shadow-[0_10px_30px_-14px_rgba(30,27,75,0.12)]">
            {eyebrow && (
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--accent)]">
                {eyebrow}
              </p>
            )}
            <h1 className="text-[24px] font-bold tracking-[-0.025em] text-[var(--text-primary)]">
              {title}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              {subtitle}
            </p>
            <div className="mt-6">{children}</div>
          </div>
        </div>
      </section>
    </main>
  );
}
