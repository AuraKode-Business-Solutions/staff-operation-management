"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface TemplateCard {
  key: string;
  label: string;
  description: string;
  defaultWorkplaceType: string;
}

interface DiffItem {
  field: string;
  before: unknown;
  after: unknown;
  changed: boolean;
}

interface PreviewData {
  template: { key: string; label: string; description: string };
  currentTemplate: string;
  capabilityChanges: DiffItem[];
  policyRuleChanges: DiffItem[];
  hasChanges: boolean;
}

export function TemplatesClient({
  templates,
  currentTemplate,
}: {
  templates: TemplateCard[];
  currentTemplate: string;
}) {
  const router = useRouter();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handlePreview(key: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    setConfirmed(false);
    setSelectedKey(key);
    try {
      const res = await fetch("/api/v1/templates/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ templateKey: key }),
      });
      const body = (await res.json().catch(() => ({}))) as PreviewData & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to preview template.");
        return;
      }
      setPreview(body);
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (!selectedKey || !confirmed) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/templates/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          templateKey: selectedKey,
          confirm: true,
          effectiveFrom,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        appliedTemplate?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to apply template.");
        return;
      }
      setMessage(`Applied template ${body.appliedTemplate}.`);
      setPreview(null);
      setConfirmed(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Starter Templates
        </h1>
        <p className="text-sm text-slate-600">
          Current template: <strong>{currentTemplate}</strong>. Templates
          prefill capabilities and default attendance policy rules—previewing
          and confirming changes is required before overwriting settings.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md bg-[var(--ok-bg)] px-3 py-2 text-sm text-[var(--ok-text)]">
          {message}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => (
          <article
            key={t.key}
            className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-white p-5"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t.label}</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {t.description}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePreview(t.key)}
              className="mt-4 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Preview {t.label}
            </button>
          </article>
        ))}
      </div>

      {preview && (
        <section className="rounded-lg border border-[#C7D2FE] bg-white p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Preview changes: {preview.currentTemplate} → {preview.template.label}
          </h2>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">
                Included features
              </h3>
              <table className="w-full text-xs">
                <tbody>
                  {preview.capabilityChanges.map((c) => (
                    <tr
                      key={c.field}
                      className={c.changed ? "bg-amber-50 font-medium" : ""}
                    >
                      <td className="py-1 font-mono">{c.field}</td>
                      <td className="py-1">{String(c.before)}</td>
                      <td className="py-1">→ {String(c.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">
                Default Attendance Policy Rules
              </h3>
              <table className="w-full text-xs">
                <tbody>
                  {preview.policyRuleChanges.map((p) => (
                    <tr
                      key={p.field}
                      className={p.changed ? "bg-amber-50 font-medium" : ""}
                    >
                      <td className="py-1 font-mono">{p.field}</td>
                      <td className="py-1">{JSON.stringify(p.before)}</td>
                      <td className="py-1">→ {JSON.stringify(p.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-4">
            <label className="text-xs text-slate-700">
              Effective from{" "}
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="ml-1 rounded-md border border-slate-300 px-2 py-1 text-xs"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-800">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I confirm overwriting the current capability and default policy settings.
            </label>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setSelectedKey(null);
                setConfirmed(false);
              }}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!confirmed || busy}
              onClick={() => void handleApply()}
              className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Confirm &amp; Apply Template
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
