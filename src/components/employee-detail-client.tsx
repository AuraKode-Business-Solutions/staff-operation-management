"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface EmployeeDetail {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  employmentType: string;
  status: string;
  joinDate: string;
  exitDate: string | null;
  deactivatedAt: string | null;
  deactivationReason: string | null;
  primaryWorkplace: { id: string; code: string; name: string };
  department: { id: string; code: string; name: string } | null;
  manager: { id: string; employeeCode: string; fullName: string } | null;
  userLinked: boolean;
}

export function EmployeeDetailClient({
  employee,
  canDeactivate,
}: {
  employee: EmployeeDetail;
  canDeactivate: boolean;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("End of employment");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleDeactivate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/deactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to deactivate employee.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleReactivate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/reactivate`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to reactivate employee.");
        return;
      }
      router.refresh();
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
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-xl font-semibold text-slate-900">
              {employee.fullName}
            </h1>
            <span
              className={
                employee.status === "ACTIVE"
                  ? "rounded-full bg-[var(--ok-bg)] px-2.5 py-0.5 text-xs font-medium text-[var(--ok-text)]"
                  : "rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700"
              }
            >
              {employee.status}
            </span>
          </div>
          <p className="font-mono text-xs text-slate-500">
            {employee.employeeCode}
          </p>
        </div>
      </div>

      <section className="rounded-lg border border-[var(--border)] bg-white p-6">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-slate-500">Email</dt>
            <dd className="mt-0.5 text-slate-900">{employee.email ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Phone</dt>
            <dd className="mt-0.5 text-slate-900">{employee.phone ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Job Title</dt>
            <dd className="mt-0.5 text-slate-900">{employee.jobTitle ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">
              Employment Type
            </dt>
            <dd className="mt-0.5 text-slate-900">{employee.employmentType}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">
              Primary Branch
            </dt>
            <dd className="mt-0.5 text-slate-900">
              {employee.primaryWorkplace.name} ({employee.primaryWorkplace.code})
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Department</dt>
            <dd className="mt-0.5 text-slate-900">
              {employee.department?.name ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">
              Reporting Manager
            </dt>
            <dd className="mt-0.5 text-slate-900">
              {employee.manager
                ? `${employee.manager.fullName} (${employee.manager.employeeCode})`
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">
              Join / Exit Dates
            </dt>
            <dd className="mt-0.5 text-slate-900">
              {employee.joinDate} → {employee.exitDate ?? "Active"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">
              Account Linked
            </dt>
            <dd className="mt-0.5 text-slate-900">
              {employee.userLinked ? "Yes" : "Not yet invited/accepted"}
            </dd>
          </div>
        </dl>

        {employee.deactivationReason && (
          <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <strong>Deactivated:</strong> {employee.deactivationReason} (
            {employee.deactivatedAt})
          </div>
        )}
      </section>

      {canDeactivate && (
        <section className="rounded-lg border border-[var(--border)] bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">
            Access Lifecycle
          </h2>
          {error && (
            <div
              role="alert"
              className="mt-3 rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          {employee.status === "ACTIVE" ? (
            <form
              onSubmit={(e) => void handleDeactivate(e)}
              className="mt-3 flex flex-wrap items-end gap-3"
            >
              <div className="min-w-[240px] flex-1">
                <label
                  htmlFor="deactivate-reason"
                  className="block text-xs font-medium text-slate-700"
                >
                  Deactivation reason
                </label>
                <input
                  id="deactivate-reason"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-red-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
              >
                Deactivate staff
              </button>
            </form>
          ) : (
            <div className="mt-3 flex items-center justify-between gap-4">
              <p className="text-sm text-slate-600">
                Historical record is preserved. Linked membership and active
                sessions for this organization are revoked.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReactivate()}
                className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                Reactivate staff
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
