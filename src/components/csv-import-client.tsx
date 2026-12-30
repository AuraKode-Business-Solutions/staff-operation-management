"use client";

import Link from "next/link";
import { useState } from "react";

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
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href="/employees"
            className="text-xs font-medium text-[var(--accent)] hover:underline"
          >
            ← Back to Staff Directory
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">
            CSV Staff Import
          </h1>
          <p className="text-sm text-slate-600">
            Paste CSV data or upload a file, preview row-level validation, and
            commit valid rows.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4">
        <div>
          <label
            htmlFor="csv-input"
            className="block text-sm font-medium text-slate-700"
          >
            CSV content
          </label>
          <textarea
            id="csv-input"
            rows={8}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-500">
            Required headers: employee_code, full_name, employment_type,
            workplace_code, join_date. Optional: email, phone, job_title,
            department_code, manager_employee_code, exit_date.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || !csv.trim()}
            onClick={() => void handlePreview()}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Preview CSV
          </button>

          {preview && preview.summary.validRows > 0 && (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={skipErrors}
                  onChange={(e) => setSkipErrors(e.target.checked)}
                />
                Skip invalid rows
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommit()}
                className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                Import {preview.summary.validRows} valid row(s)
              </button>
            </>
          )}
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
      </div>

      {preview && (
        <div className="rounded-lg border border-[var(--border)] bg-white p-5">
          <div className="mb-4 flex flex-wrap gap-4 text-sm">
            <span>
              Total rows: <strong>{preview.summary.totalRows}</strong>
            </span>
            <span className="text-[var(--ok-text)]">
              Valid: <strong>{preview.summary.validRows}</strong>
            </span>
            <span className="text-[var(--err-text)]">
              Errors: <strong>{preview.summary.errorRows}</strong>
            </span>
          </div>

          {preview.missingHeaders.length > 0 ? (
            <div className="text-sm text-[var(--err-text)]">
              Missing required headers: {preview.missingHeaders.join(", ")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Branch</th>
                    <th className="px-3 py-2">Errors</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 font-mono">{r.rowNumber}</td>
                      <td className="px-3 py-2">
                        <span
                          className={
                            r.status === "VALID"
                              ? "rounded-full bg-[var(--ok-bg)] px-2 py-0.5 text-[var(--ok-text)]"
                              : "rounded-full bg-[var(--err-bg)] px-2 py-0.5 text-[var(--err-text)]"
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {r.raw.employee_code ?? ""}
                      </td>
                      <td className="px-3 py-2">{r.raw.full_name ?? ""}</td>
                      <td className="px-3 py-2 font-mono">
                        {r.raw.workplace_code ?? ""}
                      </td>
                      <td className="px-3 py-2 text-[var(--err-text)]">
                        {r.errors.length > 0 ? r.errors.join(" ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
