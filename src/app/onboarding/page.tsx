"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export default function OnboardingPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [industryTemplate, setIndustryTemplate] = useState("RETAIL");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState("INR");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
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
        setError(body.error?.message ?? "Failed to create organization.");
        return;
      }
      router.push("/settings");
      router.refresh();
    } catch {
      setError("Network error while creating organization.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-12">
      <div className="rounded-lg border border-[var(--border)] bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">
          Create your organization
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose a starter template, working timezone, and currency. You will be
          assigned as organization Owner.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="org-name"
              className="block text-sm font-medium text-slate-700"
            >
              Organization name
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
              placeholder="e.g. Acme Retail Pvt Ltd"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="org-slug"
              className="block text-sm font-medium text-slate-700"
            >
              Slug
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
              placeholder="acme-retail"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="org-template"
              className="block text-sm font-medium text-slate-700"
            >
              Starter template
            </label>
            <select
              id="org-template"
              value={industryTemplate}
              onChange={(e) => setIndustryTemplate(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="OFFICE">Office</option>
              <option value="RETAIL">Retail</option>
              <option value="WAREHOUSE_DISTRIBUTION">
                Warehouse &amp; Distribution
              </option>
              <option value="HOSPITALITY">Hospitality</option>
              <option value="FIELD_SALES_SERVICES">
                Field Sales &amp; Services
              </option>
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="org-timezone"
                className="block text-sm font-medium text-slate-700"
              >
                Timezone (IANA)
              </label>
              <input
                id="org-timezone"
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-currency"
                className="block text-sm font-medium text-slate-700"
              >
                Currency (ISO 4217)
              </label>
              <input
                id="org-currency"
                type="text"
                required
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            <Link
              href="/employees"
              className="text-sm text-slate-600 underline underline-offset-2"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Creating..." : "Create organization"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
