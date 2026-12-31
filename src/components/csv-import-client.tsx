"use client";

import Link from "next/link";
import { useState } from "react";
import { StatusTag } from "@/components/editorial-ui";

interface PreviewRow {
  rowNumber: number;
  status: "VALID" | "ERROR";
  errors: string[];
  raw: Record<string, string>;
}

interface PreviewResponse {
  missingHeaders: string[];
  summary: { totalRows: number; validRows: number; errorRows: number };
  rows: PreviewRow[];
}

const SAMPLE_CSV = `employee_code,full_name,email,employment_type,workplace_code,department_code,join_date
EMP-101,Asha Kapoor,asha@example.invalid,FULL_TIME,BR-01,,2026-12-01
EMP-102,Bad Row,not-an-email,FULL_TIME,UNKNOWN,,2026-12-01`;

export function CsvImportClient() {
  const [csv, setCsv] = useState(SAMPLE_CSV);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [skipErrors, setSkipErrors] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handlePreview() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/employees/import/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const body = (await res.json().catch(() => ({}))) as PreviewResponse & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to preview CSV.");
        return;
      }
      setPreview(body);
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/employees/import/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ csv, skipErrors }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        importedCount?: number;
        skippedErrorCount?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Import failed.");
        return;
      }
      setMessage(
        `Imported ${body.importedCount ?? 0} employee(s) (skipped ${body.skippedErrorCount ?? 0} error row(s)).`,
      );
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <Link
            href="/employees"
            className="text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            ← Back to Staff Directory
          </Link>
          <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            CSV Staff Import
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Paste CSV data, preview row-level checks before anything is saved,
            and import valid team members.
          </p>
        </div>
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left: Input & column format */}
        <section className="lg:col-span-5 keka-card p-5 space-y-4">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            1. Paste CSV rows
          </h2>
          <div>
            <label
              htmlFor="csv-input"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              CSV content
            </label>
            <textarea
              id="csv-input"
              rows={9}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 py-2.5 font-mono text-xs focus:border-[var(--accent)] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy || !csv.trim()}
              onClick={() => void handlePreview()}
              className="inline-flex h-[40px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
            >
              {busy ? "Checking…" : "Preview CSV"}
            </button>

            {preview && preview.summary.validRows > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommit()}
                className="inline-flex h-[40px] items-center rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                Import {preview.summary.validRows} valid row(s)
              </button>
            )}
          </div>

          {preview && preview.summary.validRows > 0 && (
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={skipErrors}
                onChange={(e) => setSkipErrors(e.target.checked)}
              />
              Skip invalid rows and import valid ones only
            </label>
          )}

          <div className="rounded-[9px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs space-y-1">
            <p className="font-semibold text-[var(--text-primary)]">
              Required columns
            </p>
            <p className="font-mono text-[11px] text-[var(--text-secondary)]">
              employee_code, full_name, employment_type, workplace_code, join_date
            </p>
            <p className="pt-1 font-semibold text-[var(--text-primary)]">
              Optional columns
            </p>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">
              email, phone, job_title, department_code, manager_employee_code, exit_date
            </p>
          </div>
        </section>

        {/* Right: Preview Results */}
        <section className="lg:col-span-7 keka-card p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              2. Validation preview
            </h2>
            {preview && (
              <div className="flex flex-wrap gap-2 text-xs font-semibold tnum">
                <StatusTag tone="neutral">
                  {preview.summary.totalRows} total
                </StatusTag>
                <StatusTag tone="ok">{preview.summary.validRows} valid</StatusTag>
                <StatusTag tone={preview.summary.errorRows > 0 ? "err" : "neutral"}>
                  {preview.summary.errorRows} error
                </StatusTag>
              </div>
            )}
          </div>

          {!preview ? (
            <div className="rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-subtle)] px-6 py-12 text-center text-sm text-[var(--text-secondary)]">
              Click <strong>Preview CSV</strong> to validate every row before
              creating staff profiles.
            </div>
          ) : preview.missingHeaders.length > 0 ? (
            <div className="rounded-[9px] border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]">
              Missing required headers: {preview.missingHeaders.join(", ")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[var(--border)] text-left text-xs">
                <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3 py-2.5">Row</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Code</th>
                    <th className="px-3 py-2.5">Name</th>
                    <th className="px-3 py-2.5">Branch</th>
                    <th className="px-3 py-2.5">Issues</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {preview.rows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2.5 font-mono tnum">
                        {r.rowNumber}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusTag tone={r.status === "VALID" ? "ok" : "err"} dot>
                          {r.status === "VALID" ? "Valid" : "Error"}
                        </StatusTag>
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {r.raw.employee_code ?? ""}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                        {r.raw.full_name ?? ""}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {r.raw.workplace_code ?? ""}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--err-text)]">
                        {r.errors.length > 0 ? r.errors.join(" ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
