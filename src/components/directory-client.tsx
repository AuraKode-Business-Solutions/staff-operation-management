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
  const [submitting, setSubmitting] = useState(false);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/employees", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeCode: employeeCode.trim(),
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
        setError(body.error?.message ?? "Failed to create employee.");
        return;
      }
      setShowAdd(false);
      setEmployeeCode("");
      setFullName("");
      setEmail("");
      setJobTitle("");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Staff Directory
          </h1>
          <p className="text-sm text-slate-600">
            {role === "MANAGER"
              ? "Showing staff in your assigned branch and your own profile."
              : role === "EMPLOYEE" || role === "FIELD_REP"
                ? "Showing your own staff profile."
                : "Showing all staff in the active organization."}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canExport && (
            <a
              href="/api/v1/employees/export"
              download
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Export CSV
            </a>
          )}
          {canImport && (
            <Link
              href="/employees/import"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Import CSV
            </Link>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
            >
              {showAdd ? "Close" : "+ Add Staff"}
            </button>
          )}
        </div>
      </div>

      {canWrite && workplaces.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-text)]">
          Add at least one branch in{" "}
          <Link href="/settings" className="font-medium underline">
            Organization &amp; Branches
          </Link>{" "}
          before adding staff.
        </div>
      )}

      {showAdd && workplaces.length > 0 && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="rounded-lg border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <h2 className="mb-4 text-sm font-semibold text-slate-900">
            Add staff profile
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="emp-code"
                className="block text-xs font-medium text-slate-700"
              >
                Employee code
              </label>
              <input
                id="emp-code"
                required
                value={employeeCode}
                onChange={(e) => setEmployeeCode(e.target.value)}
                placeholder="EMP-001"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-name"
                className="block text-xs font-medium text-slate-700"
              >
                Full name
              </label>
              <input
                id="emp-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jane Doe"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-email"
                className="block text-xs font-medium text-slate-700"
              >
                Email (optional)
              </label>
              <input
                id="emp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff@example.com"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="emp-title"
                className="block text-xs font-medium text-slate-700"
              >
                Job title (optional)
              </label>
              <input
                id="emp-title"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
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
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="FULL_TIME">Full-time</option>
                <option value="PART_TIME">Part-time</option>
                <option value="CONTRACT">Contract</option>
                <option value="FIELD">Field</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-branch"
                className="block text-xs font-medium text-slate-700"
              >
                Branch / Workplace
              </label>
              <select
                id="emp-branch"
                required
                value={primaryWorkplaceId}
                onChange={(e) => setPrimaryWorkplaceId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                {workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-dept"
                className="block text-xs font-medium text-slate-700"
              >
                Department (optional)
              </label>
              <select
                id="emp-dept"
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-mgr"
                className="block text-xs font-medium text-slate-700"
              >
                Reporting manager (optional)
              </label>
              <select
                id="emp-mgr"
                value={managerEmployeeId}
                onChange={(e) => setManagerEmployeeId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">None</option>
                {employees.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({m.employeeCode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-join"
                className="block text-xs font-medium text-slate-700"
              >
                Join date
              </label>
              <input
                id="emp-join"
                type="date"
                required
                value={joinDate}
                onChange={(e) => setJoinDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Saving..." : "Save staff"}
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Branch</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {employees.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No staff records visible in your current scope.
                </td>
              </tr>
            ) : (
              employees.map((emp) => (
                <tr key={emp.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">
                    {emp.employeeCode}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/employees/${emp.id}`}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      {emp.fullName}
                    </Link>
                    {emp.email && (
                      <div className="text-xs text-slate-500">{emp.email}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {emp.primaryWorkplace.name}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {emp.department?.name ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {emp.employmentType}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        emp.status === "ACTIVE"
                          ? "rounded-full bg-[var(--ok-bg)] px-2 py-0.5 text-xs font-medium text-[var(--ok-text)]"
                          : "rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700"
                      }
                    >
                      {emp.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
