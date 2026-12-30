"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface SettingsProps {
  organization: {
    id: string;
    name: string;
    slug: string;
    industryTemplate: string;
    timezone: string;
    currency: string;
  };
  workplaces: Array<{ id: string; code: string; name: string; type: string }>;
  departments: Array<{ id: string; code: string; name: string }>;
  capabilities: Array<{ key: string; enabled: boolean }>;
}

export function SettingsClient({
  organization,
  workplaces,
  departments,
  capabilities,
}: SettingsProps) {
  const router = useRouter();
  const [branchCode, setBranchCode] = useState("");
  const [branchName, setBranchName] = useState("");
  const [branchType, setBranchType] = useState("RETAIL_BRANCH");
  const [deptCode, setDeptCode] = useState("");
  const [deptName, setDeptName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleAddBranch(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/workplaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: branchCode.trim().toUpperCase(),
          name: branchName.trim(),
          type: branchType,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to create branch.");
        return;
      }
      setBranchCode("");
      setBranchName("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDepartment(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/departments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: deptCode.trim().toUpperCase(),
          name: deptName.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to create department.");
        return;
      }
      setDeptCode("");
      setDeptName("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCapability(key: string, enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/organizations/capabilities", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capabilities: [{ key, enabled }] }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(body.error?.message ?? "Failed to update capability.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          {organization.name}
        </h1>
        <p className="text-sm text-slate-600">
          Slug: <span className="font-mono">{organization.slug}</span> ·
          Template: {organization.industryTemplate} · Timezone:{" "}
          {organization.timezone} · Currency: {organization.currency}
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

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">
          Branches &amp; work locations
        </h2>
        <form
          onSubmit={(e) => void handleAddBranch(e)}
          className="grid gap-3 sm:grid-cols-4"
        >
          <input
            required
            aria-label="Branch code"
            placeholder="Code (e.g. BR-01)"
            value={branchCode}
            onChange={(e) => setBranchCode(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
          />
          <input
            required
            aria-label="Branch name"
            placeholder="Branch name"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
          />
          <select
            aria-label="Branch type"
            value={branchType}
            onChange={(e) => setBranchType(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="OFFICE">Office</option>
            <option value="RETAIL_BRANCH">Retail Branch</option>
            <option value="WAREHOUSE">Warehouse</option>
            <option value="FIELD_TERRITORY">Field Territory</option>
          </select>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            Add branch
          </button>
        </form>

        <ul className="divide-y divide-slate-100 text-sm">
          {workplaces.length === 0 ? (
            <li className="py-3 text-slate-500">No branches added yet.</li>
          ) : (
            workplaces.map((w) => (
              <li
                key={w.id}
                className="flex items-center justify-between py-2.5"
              >
                <span>
                  <span className="font-mono text-xs text-slate-500">
                    {w.code}
                  </span>{" "}
                  <strong className="font-medium text-slate-900">
                    {w.name}
                  </strong>
                </span>
                <span className="text-xs text-slate-500">{w.type}</span>
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Departments</h2>
        <form
          onSubmit={(e) => void handleAddDepartment(e)}
          className="grid gap-3 sm:grid-cols-3"
        >
          <input
            required
            aria-label="Department code"
            placeholder="Code (e.g. SALES)"
            value={deptCode}
            onChange={(e) => setDeptCode(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
          />
          <input
            required
            aria-label="Department name"
            placeholder="Department name"
            value={deptName}
            onChange={(e) => setDeptName(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Add department
          </button>
        </form>

        <ul className="divide-y divide-slate-100 text-sm">
          {departments.length === 0 ? (
            <li className="py-3 text-slate-500">No departments added yet.</li>
          ) : (
            departments.map((d) => (
              <li key={d.id} className="py-2">
                <span className="font-mono text-xs text-slate-500">
                  {d.code}
                </span>{" "}
                <span className="text-slate-900">{d.name}</span>
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Features your business uses
        </h2>
        <p className="text-xs text-slate-500">
          Turn features on or off anytime. Turning a feature off keeps all past
          records safely visible.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {capabilities.map((cap) => (
            <label
              key={cap.key}
              className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-sm"
            >
              <span className="font-mono text-xs text-slate-800">
                {cap.key}
              </span>
              <input
                type="checkbox"
                checked={cap.enabled}
                disabled={busy}
                onChange={(e) =>
                  void handleToggleCapability(cap.key, e.target.checked)
                }
              />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
