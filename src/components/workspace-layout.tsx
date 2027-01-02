import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IconHelp } from "@/components/icons";

/**
 * Shared warm-editorial responsive workspace primitives.
 * Uses fine hairlines, contrasting stone/white surfaces, and crisp hierarchy
 * across 390 px, 768 px, 1024 px, 1440 px, and 1920 px viewports.
 */

export function WorkspaceHeader(props: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  helpHref?: string;
  helpLabel?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 border-b border-[var(--border)] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 max-w-3xl">
        {props.eyebrow && (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)] tnum">
            {props.eyebrow}
          </p>
        )}
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[var(--text-primary)] lg:text-[28px]">
          {props.title}
        </h1>
        {props.subtitle && (
          <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
            {props.subtitle}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {props.helpHref && (
          <Link
            href={props.helpHref}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] whitespace-nowrap transition-colors sm:hidden"
          >
            <IconHelp size={14} />
            {props.helpLabel ?? "Guide"}
          </Link>
        )}
        {props.actions}
      </div>
    </header>
  );
}

export function WideWorkspace({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("w-full space-y-6", className)}>{children}</div>
  );
}

export function SplitWorkspace({
  list,
  detail,
  className,
}: {
  list: ReactNode;
  detail: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start",
        className,
      )}
    >
      <div className="lg:col-span-5 space-y-3 min-w-0">{list}</div>
      <div className="lg:col-span-7 lg:sticky lg:top-20 min-w-0">{detail}</div>
    </div>
  );
}

export function HelpTipBanner(props: {
  title: string;
  description: string;
  href: string;
  linkText: string;
}) {
  return (
    <aside className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-[var(--color-info-border)] bg-[var(--info-bg)] px-4 py-3 text-xs text-[var(--info-text)]">
      <div className="min-w-0">
        <p className="font-semibold">{props.title}</p>
        <p className="mt-0.5 opacity-90">{props.description}</p>
      </div>
      <Link
        href={props.href}
        className="shrink-0 rounded-[var(--radius-control)] border border-[var(--color-info-border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--info-text)] hover:bg-[var(--surface-low)]"
      >
        {props.linkText}
      </Link>
    </aside>
  );
}
