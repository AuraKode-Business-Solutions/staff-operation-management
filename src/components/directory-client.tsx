"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import type { OrganizationRole } from "@prisma/client";
import { IconSearch, IconUsers } from "@/components/icons";
import { StatusTag } from "@/components/editorial-ui";

interface WorkplaceOption {
  id: string;
  code: string;
  name: string;
}

interface DepartmentOption {
  id: string;
  code: string;
  name: string;
}

export interface DirectoryEmployeeRow {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  employmentType: string;
  status: string;
  joinDate: string;
  primaryWorkplace: { id: string; code: string; name: string };
  department: { id: string; code: string; name: string } | null;
  manager: { id: string; employeeCode: string; fullName: string } | null;
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACT: "Contract",
  FIELD: "Field staff",
};

const AVATAR_TONES = [
  "bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]",
  "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
  "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]",
  "bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]",
  "bg-[#FDF2F8] text-[#BE185D] border-[#FBCFE8]",
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

function avatarTone(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_TONES[sum % AVATAR_TONES.length] ?? AVATAR_TONES[0]!;
}

export function DirectoryClient({
  role,
  employees,
  workplaces,
  departments,
  canWrite,
  canExport,
  canImport,
}: {
  role: OrganizationRole;
  employees: DirectoryEmployeeRow[];
  workplaces: WorkplaceOption[];
  departments: DepartmentOption[];
  canWrite: boolean;
  canExport: boolean;
  canImport: boolean;
}) {
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(false);
  const [query, setQuery] = useState("");
  const [branchFilter, setBranchFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");

  const [employeeCode, setEmployeeCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [employmentType, setEmploymentType] = useState("FULL_TIME");
  const [primaryWorkplaceId, setPrimaryWorkplaceId] = useState(
    workplaces[0]?.id ?? "",
  );
  const [departmentId, setDepartmentId] = useState("");
  const [managerEmployeeId, setManagerEmployeeId] = useState("");
  const [joinDate, setJoinDate] = useState("2026-12-29");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees.filter((emp) => {
      if (branchFilter !== "ALL" && emp.primaryWorkplace.id !== branchFilter) {
        return false;
      }
      if (statusFilter === "ACTIVE" && emp.status !== "ACTIVE") return false;
      if (statusFilter === "INACTIVE" && emp.status === "ACTIVE") return false;
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeCode.toLowerCase().includes(q) ||
        (emp.email?.toLowerCase().includes(q) ?? false) ||
        (emp.jobTitle?.toLowerCase().includes(q) ?? false) ||
        (emp.department?.name.toLowerCase().includes(q) ?? false) ||
        emp.primaryWorkplace.name.toLowerCase().includes(q)
      );
    });
  }, [employees, query, branchFilter, statusFilter]);

  const activeCount = employees.filter((e) => e.status === "ACTIVE").length;
  const inactiveCount = employees.length - activeCount;

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const codeToUse =
        employeeCode.trim() || `STF-${String(employees.length + 1).padStart(3, "0")}`;
      const res = await fetch("/api/v1/employees", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeCode: codeToUse,
          fullName: fullName.trim(),
          email: email.trim() || undefined,
          jobTitle: jobTitle.trim() || undefined,
          employmentType,
          primaryWorkplaceId,
          departmentId: departmentId || null,
          managerEmployeeId: managerEmployeeId || null,
          joinDate,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(
          body.error?.message ??
            "Could not add this staff member. Check the ID and email, then try again.",
        );
        return;
      }
      setShowAdd(false);
      setEmployeeCode("");
      setFullName("");
      setEmail("");
      setJobTitle("");
      setMessage("Staff member added.");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const subtitle =
    role === "MANAGER"
      ? "People assigned to your location and your own profile."
      : role === "EMPLOYEE" || role === "FIELD_REP"
        ? "Your staff profile and work location."
        : "Everyone working across your business.";

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Staff Directory
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canImport && (
            <Link
              href="/employees/import"
              className="inline-flex h-[36px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Import CSV
            </Link>
          )}
          {canExport && employees.length > 0 && (
            <a
              href="/api/v1/employees/export"
              download
              className="inline-flex h-[36px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Export CSV
            </a>
          )}
          {canWrite && workplaces.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex h-[36px] items-center gap-1.5 rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_2px_8px_rgba(79,70,229,0.25)] transition-colors"
            >
              <IconUsers size={14} />
              {showAdd ? "Close form" : "Add staff member"}
            </button>
          )}
        </div>
      </header>

      {message && (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]"
        >
          {message}
        </div>
      )}

      {canWrite && workplaces.length === 0 && (
        <div className="rounded-[12px] border border-[var(--warn-border)] bg-[var(--warn-bg)] p-5 text-sm text-[var(--warn-text)]">
          <p className="font-semibold">Add a location first</p>
          <p className="mt-1">
            Before adding staff, tell us where your team works (office, store,
            or site).
          </p>
          <Link
            href="/workplaces"
            className="mt-3 inline-block rounded-[8px] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Add your first location
          </Link>
        </div>
      )}

      {showAdd && workplaces.length > 0 && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="keka-card space-y-4 p-5"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Add a staff member
            </h2>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Close
            </button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="emp-name"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Full name
              </label>
              <input
                id="emp-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-branch"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Work location
              </label>
              <select
                id="emp-branch"
                required
                value={primaryWorkplaceId}
                onChange={(e) => setPrimaryWorkplaceId(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                {workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-email"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Email (optional)
              </label>
              <input
                id="emp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="priya@yourbusiness.com"
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-join"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Start date
              </label>
              <input
                id="emp-join"
                type="date"
                required
                value={joinDate}
                onChange={(e) => setJoinDate(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <details className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--text-secondary)]">
              More details (staff ID, job title, type, team, manager)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label
                  htmlFor="emp-code"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Staff ID
                </label>
                <input
                  id="emp-code"
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value)}
                  placeholder={`STF-${String(employees.length + 1).padStart(3, "0")}`}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="emp-title"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Job title
                </label>
                <input
                  id="emp-title"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="emp-type"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Employment type
                </label>
                <select
                  id="emp-type"
                  value={employmentType}
                  onChange={(e) => setEmploymentType(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="FULL_TIME">Full-time</option>
                  <option value="PART_TIME">Part-time</option>
                  <option value="CONTRACT">Contract</option>
                  <option value="FIELD">Field staff</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="emp-dept"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Team / Department
                </label>
                <select
                  id="emp-dept"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="emp-mgr"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Reports to
                </label>
                <select
                  id="emp-mgr"
                  value={managerEmployeeId}
                  onChange={(e) => setManagerEmployeeId(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {employees.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </details>

          {error && (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-[8px] border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-[8px] bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {submitting ? "Saving..." : "Save staff member"}
            </button>
          </div>
        </form>
      )}

      {/* Search & filter toolbar */}
      {employees.length > 0 && (
        <section className="keka-card flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:max-w-[360px]">
              <IconSearch
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, ID, email, or team…"
                aria-label="Search staff"
                className="h-[36px] w-full rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] pl-9 pr-3 text-[13px] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
              />
            </div>

            {workplaces.length > 1 && (
              <select
                aria-label="Filter by location"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="h-[36px] rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[12.5px] font-medium text-[var(--text-primary)]"
              >
                <option value="ALL">All locations ({workplaces.length})</option>
                {workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="Filter by status"
              className="inline-flex items-center gap-1 rounded-[8px] bg-[var(--canvas-bg)] p-0.5 text-[11.5px]"
            >
              {(
                [
                  { id: "ALL", label: `All (${employees.length})` },
                  { id: "ACTIVE", label: `Active (${activeCount})` },
                  ...(inactiveCount > 0
                    ? [{ id: "INACTIVE" as const, label: `Inactive (${inactiveCount})` }]
                    : []),
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === t.id}
                  onClick={() => setStatusFilter(t.id)}
                  className={`rounded-[6px] px-2.5 py-1 font-semibold whitespace-nowrap transition-all ${
                    statusFilter === t.id
                      ? "bg-white text-[var(--accent)] shadow-sm"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-[var(--text-muted)] tnum">
              Showing {filtered.length} of {employees.length}
            </span>
          </div>
        </section>
      )}

      {employees.length === 0 ? (
        <div className="keka-card border-dashed p-10 text-center">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            No staff profiles yet
          </p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {canWrite
              ? "Add your first team member above, or upload a spreadsheet using Import CSV."
              : "You don't have any staff records assigned in your view yet."}
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="keka-card p-8 text-center">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            No matching team members
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Try clearing your search or choosing another location.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setBranchFilter("ALL");
              setStatusFilter("ALL");
            }}
            className="mt-3 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto keka-card md:block">
            <table className="min-w-full divide-y divide-[var(--border)] text-left text-[13px]">
              <thead className="bg-[var(--surface-subtle)] text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3">Team member</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Joined</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((emp) => (
                  <tr
                    key={emp.id}
                    className="hover:bg-[var(--surface-subtle)] transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <Link
                        href={`/employees/${emp.id}`}
                        className="flex items-center gap-3 group"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-[11.5px] font-bold ${avatarTone(emp.fullName)}`}
                        >
                          {initials(emp.fullName)}
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] truncate">
                            {emp.fullName}
                            <span className="ml-2 font-mono text-[10.5px] font-normal text-[var(--text-muted)]">
                              {emp.employeeCode}
                            </span>
                          </p>
                          <p className="text-xs text-[var(--text-muted)] truncate">
                            {emp.email ?? emp.jobTitle ?? "No email added"}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-[var(--text-primary)] whitespace-nowrap">
                      {emp.primaryWorkplace.name}
                    </td>
                    <td className="px-4 py-3.5 text-[var(--text-secondary)]">
                      {emp.department?.name ?? "—"}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {EMPLOYMENT_LABELS[emp.employmentType] ??
                        emp.employmentType}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[var(--text-muted)] whitespace-nowrap tnum">
                      {emp.joinDate}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusTag
                        tone={emp.status === "ACTIVE" ? "ok" : "neutral"}
                        dot
                      >
                        {emp.status === "ACTIVE" ? "Active" : "Inactive"}
                      </StatusTag>
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <Link
                        href={`/employees/${emp.id}`}
                        className="inline-flex h-[30px] items-center rounded-[7px] border border-[var(--border)] bg-white px-2.5 text-[11.5px] font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:border-[var(--color-brand-indigo-border)] transition-colors"
                      >
                        Open →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone-friendly cards */}
          <div className="space-y-2.5 md:hidden">
            {filtered.map((emp) => (
              <Link
                key={emp.id}
                href={`/employees/${emp.id}`}
                className="keka-card keka-card-interactive flex items-center justify-between gap-3 p-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-[11.5px] font-bold ${avatarTone(emp.fullName)}`}
                  >
                    {initials(emp.fullName)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {emp.fullName}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] truncate">
                      {emp.primaryWorkplace.name}
                      {emp.department ? ` · ${emp.department.name}` : ""}
                    </p>
                  </div>
                </div>
                <StatusTag
                  tone={emp.status === "ACTIVE" ? "ok" : "neutral"}
                  dot
                >
                  {emp.status === "ACTIVE" ? "Active" : "Inactive"}
                </StatusTag>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
