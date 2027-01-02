"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthShell } from "@/components/auth-shell";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

const BUSINESS_TYPES = [
  {
    key: "OFFICE",
    title: "Office",
    hint: "Desk team, fixed lunch break, GPS or remote check-in.",
  },
  {
    key: "RETAIL",
    title: "Retail store",
    hint: "One or more shops, counter tablet check-in, actual break punches.",
  },
  {
    key: "WAREHOUSE_DISTRIBUTION",
    title: "Warehouse & delivery",
    hint: "Rotating shifts, large check-in zone, optional field reps.",
  },
  {
    key: "HOSPITALITY",
    title: "Hospitality",
    hint: "Restaurant, cafe, or hotel with overnight & shift teams.",
  },
  {
    key: "FIELD_SALES_SERVICES",
    title: "Field sales & service",
    hint: "Staff visiting customer sites with remote check-in.",
  },
] as const;

export default function OnboardingPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [industryTemplate, setIndustryTemplate] = useState("OFFICE");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState("INR");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const computedSlug = (slug || slugify(name)).trim().toLowerCase();
    if (!computedSlug) {
      setError("Enter a business name so we can create a web address for it.");
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: computedSlug,
          industryTemplate,
          timezone: timezone.trim(),
          currency: currency.trim().toUpperCase(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };
      if (res.status === 401) {
        router.push("/sign-in?next=/onboarding");
        return;
      }
      if (!res.ok) {
        setError(
          body.error?.code === "CONFLICT"
            ? "That short web address is already taken. Open Advanced settings and try a slightly different one."
            : (body.error?.message ??
                "We couldn't create your business. Check your details and try again."),
        );
        return;
      }
      router.push("/workplaces");
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Step 1 of 2"
      title="Set up your business"
      subtitle="We'll start you with sensible attendance rules for your business type. You can change any rule later."
      maxWidth="lg"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        <div>
          <label
            htmlFor="org-name"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Business name
          </label>
          <input
            id="org-name"
            type="text"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
            placeholder="e.g. Sunrise Corner Store"
            className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="org-template"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            What kind of business is this?
          </label>
          <select
            id="org-template"
            value={industryTemplate}
            onChange={(e) => setIndustryTemplate(e.target.value)}
            className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          >
            {BUSINESS_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.title} — {t.hint}
              </option>
            ))}
          </select>
        </div>

        <details className="rounded-[9px] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
          <summary className="cursor-pointer text-xs font-semibold text-[var(--text-secondary)]">
            Advanced settings (web address, time zone, currency)
          </summary>
          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="org-slug"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Short web address (slug)
              </label>
              <input
                id="org-slug"
                type="text"
                required
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value);
                }}
                placeholder="sunrise-corner-store"
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Lowercase letters, numbers, and hyphens only.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="org-timezone"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Time zone
                </label>
                <input
                  id="org-timezone"
                  type="text"
                  required
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="org-currency"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Currency
                </label>
                <input
                  id="org-currency"
                  type="text"
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </details>

        {error && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3.5 py-2.5 text-sm text-[var(--err-text)]"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="h-[42px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_4px_12px_-4px_rgba(79,70,229,0.5)] disabled:opacity-60 transition-colors"
        >
          {submitting ? "Setting up..." : "Create business"}
        </button>

        <p className="text-center text-xs text-[var(--text-muted)]">
          Already belong to a business?{" "}
          <Link
            href="/home"
            className="font-semibold text-[var(--accent)] hover:underline"
          >
            Back to dashboard
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
