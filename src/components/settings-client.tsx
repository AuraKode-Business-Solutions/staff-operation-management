"use client";

import Link from "next/link";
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

const TEMPLATE_LABELS: Record<string, string> = {
  OFFICE: "Office & corporate",
  RETAIL: "Retail store",
  WAREHOUSE: "Warehouse & distribution",
  HOSPITALITY: "Hospitality & cafe",
  FIELD_SALES: "Field sales & services",
};

const WORKPLACE_TYPE_LABELS: Record<string, string> = {
  OFFICE: "Office",
  RETAIL_BRANCH: "Retail branch",
  WAREHOUSE: "Warehouse",
  FIELD_TERRITORY: "Field territory",
};

const CAPABILITY_META: Record<string, { label: string; desc: string }> = {
  employee_portal: {
    label: "Employee portal",
    desc: "Self-service hub for shifts, balances, and requests",
  },
  shifts: {
    label: "Weekly rosters & shifts",
    desc: "Shift templates, publishing, holidays, and swaps",
  },
  geofence: {
    label: "Location check-in (GPS)",
    desc: "Verify clock-ins against each branch radius",
  },
  breaks: {
    label: "Break tracking",
    desc: "Fixed lunch deductions and actual break punches",
  },
  kiosk: {
    label: "Shared branch kiosk",
    desc: "Counter tablet check-in with PINs and offline sync",
  },
  field_sales: {
    label: "Field sales & visits",
    desc: "Client visits and alternate work locations",
  },
  leave: {
    label: "Leave & time off",
    desc: "Balances, half-day requests, and coverage checks",
  },
  expenses: {
    label: "Expenses",
    desc: "Staff reimbursement claims (upcoming phase)",
  },
  payroll: {
    label: "Payroll",
    desc: "Payable time exports and salary runs (upcoming phase)",
  },
};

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
        setError(body.error?.message ?? "Failed to update feature.");
        return;
      }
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
            {organization.name}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {TEMPLATE_LABELS[organization.industryTemplate] ??
              organization.industryTemplate}{" "}
            · {organization.timezone} · {organization.currency}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/templates"
            className="inline-flex h-[36px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
          >
            Starter templates
          </Link>
          <Link
            href="/policies"
            className="inline-flex h-[36px] items-center rounded-[8px] bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Attendance rules
          </Link>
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

      {/* 2-Column Composed Settings Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT (7 cols): Branches & Departments */}
        <div className="lg:col-span-7 space-y-5 min-w-0">
          <section className="keka-card p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Branches &amp; work locations
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Configure GPS radii and check-in methods under{" "}
                  <Link
                    href="/workplaces"
                    className="font-semibold text-[var(--accent)] hover:underline"
                  >
                    Sites &amp; locations
                  </Link>
                  .
                </p>
              </div>
              <span className="rounded-[6px] bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)] tnum">
                {workplaces.length}
              </span>
            </div>

            <form
              onSubmit={(e) => void handleAddBranch(e)}
              className="grid gap-2.5 sm:grid-cols-12"
            >
              <input
                required
                aria-label="Branch code"
                placeholder="Code (BR-01)"
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                className="sm:col-span-3 rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-xs font-mono"
              />
              <input
                required
                aria-label="Branch name"
                placeholder="Branch name"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="sm:col-span-4 rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
              <select
                aria-label="Branch type"
                value={branchType}
                onChange={(e) => setBranchType(e.target.value)}
                className="sm:col-span-3 rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-2 text-xs"
              >
                <option value="OFFICE">Office</option>
                <option value="RETAIL_BRANCH">Retail branch</option>
                <option value="WAREHOUSE">Warehouse</option>
                <option value="FIELD_TERRITORY">Field territory</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="sm:col-span-2 rounded-[8px] bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 whitespace-nowrap"
              >
                Add
              </button>
            </form>

            <ul className="divide-y divide-[var(--border)] text-sm">
              {workplaces.length === 0 ? (
                <li className="py-3 text-xs text-[var(--text-muted)]">
                  No branches added yet.
                </li>
              ) : (
                workplaces.map((w) => (
                  <li
                    key={w.id}
                    className="flex items-center justify-between gap-2 py-3"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {w.name}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-[var(--text-muted)]">
                        {w.code}
                      </span>
                    </div>
                    <span className="rounded-[6px] bg-[var(--surface-subtle)] border border-[var(--border)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                      {WORKPLACE_TYPE_LABELS[w.type] ?? w.type}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="keka-card p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Teams &amp; departments
              </h2>
              <span className="rounded-[6px] bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)] tnum">
                {departments.length}
              </span>
            </div>

            <form
              onSubmit={(e) => void handleAddDepartment(e)}
              className="grid gap-2.5 sm:grid-cols-12"
            >
              <input
                required
                aria-label="Department code"
                placeholder="Code (SALES)"
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="sm:col-span-3 rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-xs font-mono"
              />
              <input
                required
                aria-label="Department name"
                placeholder="Team or department name"
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                className="sm:col-span-6 rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="sm:col-span-3 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                Add team
              </button>
            </form>

            <ul className="divide-y divide-[var(--border)] text-sm">
              {departments.length === 0 ? (
                <li className="py-3 text-xs text-[var(--text-muted)]">
                  No teams added yet.
                </li>
              ) : (
                departments.map((d) => (
                  <li key={d.id} className="flex items-center justify-between py-2.5">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {d.name}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {d.code}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>

        {/* RIGHT (5 cols): Features your business uses */}
        <aside className="lg:col-span-5 space-y-5 min-w-0">
          <section className="keka-card p-5 space-y-3">
            <div className="border-b border-[var(--border)] pb-3">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Features your business uses
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Turn features on or off anytime. Turning a feature off preserves
                all past records safely.
              </p>
            </div>

            <ul className="divide-y divide-[var(--border)]">
              {capabilities.map((cap) => {
                const meta = CAPABILITY_META[cap.key] ?? {
                  label: cap.key,
                  desc: "",
                };
                return (
                  <li key={cap.key}>
                    <label className="flex cursor-pointer items-start justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {meta.label}
                        </p>
                        {meta.desc && (
                          <p className="text-[11.5px] text-[var(--text-muted)]">
                            {meta.desc}
                          </p>
                        )}
                      </div>
                      <input
                        type="checkbox"
                        checked={cap.enabled}
                        disabled={busy}
                        onChange={(e) =>
                          void handleToggleCapability(cap.key, e.target.checked)
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-strong)] text-[var(--accent)] focus:ring-[var(--accent)]"
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
