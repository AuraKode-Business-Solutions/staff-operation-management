import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SemanticTone = "ok" | "warn" | "err" | "info" | "neutral" | "teal";

const TONE_CLASSES: Record<SemanticTone, { wrap: string; dot: string }> = {
  ok: {
    wrap: "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--ok-border)]",
    dot: "bg-[var(--color-ok-dot)]",
  },
  warn: {
    wrap: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
    dot: "bg-[var(--color-warn-dot)]",
  },
  err: {
    wrap: "bg-[var(--err-bg)] text-[var(--err-text)] border-[var(--err-border)]",
    dot: "bg-[var(--color-err-dot)]",
  },
  info: {
    wrap: "bg-[var(--info-bg)] text-[var(--info-text)] border-[var(--info-border)]",
    dot: "bg-[var(--color-info-dot)]",
  },
  teal: {
    wrap: "bg-[var(--accent-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal-border)]",
    dot: "bg-[var(--accent)]",
  },
  neutral: {
    wrap: "bg-[var(--surface-subtle)] text-[var(--text-secondary)] border-[var(--border)]",
    dot: "bg-[var(--text-muted)]",
  },
};

export function StatusTag({
  tone = "neutral",
  dot = false,
  className,
  children,
}: {
  tone?: SemanticTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-2 py-0.5 text-[11px] font-semibold leading-4 tracking-[0.01em] whitespace-nowrap",
        styles.wrap,
        className,
      )}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", styles.dot)}
        />
      )}
      {children}
    </span>
  );
}

/**
 * Editorial panel — flat white surface bounded by a fine warm-stone hairline,
 * NO drop shadow soup. Use sparingly for primary working zones.
 */
export function EditorialPanel({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PanelHeader({
  eyebrow,
  title,
  subtitle,
  action,
  className,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5",
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            {eyebrow}
          </p>
        )}
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          {title}
        </h2>
        {subtitle && (
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function ActionLink({
  href,
  variant = "secondary",
  className,
  children,
}: {
  href: string;
  variant?: "primary" | "secondary" | "ghost";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors",
        variant === "primary" &&
          "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]",
        variant === "secondary" &&
          "border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]",
        variant === "ghost" &&
          "text-[var(--accent)] hover:bg-[var(--accent-soft)]",
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[var(--radius-panel)] border border-dashed border-[var(--border-strong)] bg-[var(--surface-low)] px-6 py-10 text-center">
      <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
        {description}
      </p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
