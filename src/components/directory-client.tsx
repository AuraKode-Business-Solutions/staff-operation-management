"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { OrganizationRole } from "@prisma/client";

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">
            Staff
          </h1>
          <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/help#getting-started"
            className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            How to use
          </a>
          {canWrite && workplaces.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              {showAdd ? "Close form" : "+ Add staff member"}
            </button>
          )}
          {canImport && (
            <Link
              href="/employees/import"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Import CSV
            </Link>
          )}
          {canExport && employees.length > 0 && (
            <a
              href="/api/v1/employees/export"
              download
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Export CSV
            </a>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-lg border border-emerald-200 bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]">
          {message}
        </div>
      )}

      {canWrite && workplaces.length === 0 && (
        <div className="rounded-xl border border-amber-200 bg-[var(--warn-bg)] p-5 text-sm text-[var(--warn-text)]">
          <p className="font-medium">Add a location first</p>
          <p className="mt-1">
            Before adding staff, tell us where your team works (office, store,
            or site).
          </p>
          <Link
            href="/workplaces"
            className="mt-3 inline-block rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
          >
            Add your first location
          </Link>
        </div>
      )}

      {showAdd && workplaces.length > 0 && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="space-y-4 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Add a staff member
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="emp-name"
                className="block text-sm font-medium text-slate-800"
              >
                Full name
              </label>
              <input
                id="emp-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-branch"
                className="block text-sm font-medium text-slate-800"
              >
                Work location
              </label>
              <select
                id="emp-branch"
                required
                value={primaryWorkplaceId}
                onChange={(e) => setPrimaryWorkplaceId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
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
                className="block text-sm font-medium text-slate-800"
              >
                Email (optional — used if you invite them)
              </label>
              <input
                id="emp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="priya@yourbusiness.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-join"
                className="block text-sm font-medium text-slate-800"
              >
                Start date
              </label>
              <input
                id="emp-join"
                type="date"
                required
                value={joinDate}
                onChange={(e) => setJoinDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">
              More details (staff ID, job title, type, team, manager)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="emp-code"
                  className="block text-xs font-medium text-slate-700"
                >
                  Staff ID (auto-filled if empty)
                </label>
                <input
                  id="emp-code"
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value)}
                  placeholder={`STF-${String(employees.length + 1).padStart(3, "0")}`}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="emp-title"
                  className="block text-xs font-medium text-slate-700"
                >
                  Job title
                </label>
                <input
                  id="emp-title"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="emp-type"
                  className="block text-xs font-medium text-slate-700"
                >
                  Employment type
                </label>
                <select
                  id="emp-type"
                  value={employmentType}
                  onChange={(e) => setEmploymentType(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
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
                  className="block text-xs font-medium text-slate-700"
                >
                  Team / Department
                </label>
                <select
                  id="emp-dept"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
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
                  className="block text-xs font-medium text-slate-700"
                >
                  Reports to
                </label>
                <select
                  id="emp-mgr"
                  value={managerEmployeeId}
                  onChange={(e) => setManagerEmployeeId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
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
              className="rounded-lg border border-red-200 bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Saving..." : "Save staff member"}
            </button>
          </div>
        </form>
      )}

      {employees.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No staff profiles yet
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {canWrite
              ? "Add your first team member above, or upload a spreadsheet using Import CSV."
              : "You don't have any staff records assigned in your view yet."}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-xl border border-[var(--border)] bg-white md:block">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Work location</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link
                        href={`/employees/${emp.id}`}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        {emp.fullName}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {emp.email ?? emp.employeeCode}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {emp.primaryWorkplace.name}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {emp.department?.name ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {EMPLOYMENT_LABELS[emp.employmentType] ??
                        emp.employmentType}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          emp.status === "ACTIVE"
                            ? "rounded-full bg-[var(--ok-bg)] px-2.5 py-0.5 text-xs font-medium text-[var(--ok-text)]"
                            : "rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700"
                        }
                      >
                        {emp.status === "ACTIVE" ? "ACTIVE" : "INACTIVE"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone-friendly cards */}
          <div className="space-y-3 md:hidden">
            {employees.map((emp) => (
              <Link
                key={emp.id}
                href={`/employees/${emp.id}`}
                className="block rounded-xl border border-[var(--border)] bg-white p-4 hover:border-teal-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {emp.fullName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {emp.primaryWorkplace.name}
                      {emp.department ? ` · ${emp.department.name}` : ""}
                    </p>
                  </div>
                  <span
                    className={
                      emp.status === "ACTIVE"
                        ? "rounded-full bg-[var(--ok-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--ok-text)]"
                        : "rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                    }
                  >
                    {emp.status}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
