"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { StatusTag } from "@/components/editorial-ui";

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
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Starter Templates
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Templates prefill features and default attendance rules. Previewing
            and confirming changes is required before overwriting your setup.
          </p>
        </div>
        <StatusTag tone="teal" dot>
          Current: {currentTemplate.replaceAll("_", " ")}
        </StatusTag>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]"
        >
          {message}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => {
          const isCurrent = t.key === currentTemplate;
          const isSelected = t.key === selectedKey;
          return (
            <article
              key={t.key}
              className={`keka-card flex flex-col justify-between p-5 transition-all ${
                isSelected
                  ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[#FAFBFF]"
                  : "keka-card-interactive"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    {t.label}
                  </h2>
                  {isCurrent && <StatusTag tone="ok" dot>Active</StatusTag>}
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  {t.description}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePreview(t.key)}
                className={`mt-5 inline-flex h-[36px] items-center justify-center rounded-[8px] px-3.5 text-xs font-semibold transition-colors ${
                  isSelected
                    ? "bg-[var(--accent)] text-white"
                    : "border border-[var(--border-strong)] bg-white text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                }`}
              >
                Preview {t.label}
              </button>
            </article>
          );
        })}
      </div>

      {preview && (
        <section className="keka-card border-[var(--color-brand-indigo-border)] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Preview changes: {preview.currentTemplate.replaceAll("_", " ")} →{" "}
              {preview.template.label}
            </h2>
            <StatusTag tone={preview.hasChanges ? "warn" : "ok"}>
              {preview.hasChanges ? "Changes detected" : "Matches current"}
            </StatusTag>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Included features
              </h3>
              <div className="overflow-x-auto rounded-[9px] border border-[var(--border)]">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[var(--border)]">
                    {preview.capabilityChanges.map((c) => (
                      <tr
                        key={c.field}
                        className={c.changed ? "bg-[var(--warn-bg)] font-semibold" : ""}
                      >
                        <td className="px-3 py-2 font-mono">{c.field}</td>
                        <td className="px-2 py-2 text-[var(--text-muted)]">
                          {String(c.before)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          → {String(c.after)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Default attendance rules
              </h3>
              <div className="overflow-x-auto rounded-[9px] border border-[var(--border)]">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[var(--border)]">
                    {preview.policyRuleChanges.map((p) => (
                      <tr
                        key={p.field}
                        className={p.changed ? "bg-[var(--warn-bg)] font-semibold" : ""}
                      >
                        <td className="px-3 py-2 font-mono">{p.field}</td>
                        <td className="px-2 py-2 text-[var(--text-muted)]">
                          {JSON.stringify(p.before)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          → {JSON.stringify(p.after)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-medium text-[var(--text-secondary)]">
                Apply from{" "}
                <input
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  className="ml-1.5 rounded-[7px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I confirm overwriting current feature and default rule settings.
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setSelectedKey(null);
                  setConfirmed(false);
                }}
                className="inline-flex h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!confirmed || busy}
                onClick={() => void handleApply()}
                className="inline-flex h-[38px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Confirm &amp; apply template
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
