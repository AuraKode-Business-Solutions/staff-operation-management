import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared responsive workspace layout primitives so desktop (1440–1920 px),
 * tablet (768–1024 px), and phone (390 px) screens use available space cleanly
 * according to the task instead of centering a narrow phone column everywhere.
 */

export function WorkspaceHeader(props: {
  title: string;
  subtitle?: string;
  helpHref?: string;
  helpLabel?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 lg:text-[26px]">
          {props.title}
        </h1>
        {props.subtitle && (
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            {props.subtitle}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {props.helpHref && (
          <Link
            href={props.helpHref}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-outline-soft bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-surface-container"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-400 text-[10px] font-bold"
            >
              ?
            </span>
            {props.helpLabel ?? "How to use"}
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
    <aside className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info-dot/25 bg-info-bg px-4 py-3 text-xs text-info-text">
      <div className="min-w-0">
        <p className="font-semibold">{props.title}</p>
        <p className="mt-0.5 opacity-90">{props.description}</p>
      </div>
      <Link
        href={props.href}
        className="shrink-0 rounded-lg border border-info-dot/30 bg-white px-3 py-1.5 text-xs font-semibold text-info-text hover:bg-surface-low"
      >
        {props.linkText}
      </Link>
    </aside>
  );
}
