"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface InviteRow {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  workplace: { id: string; code: string; name: string } | null;
  employee: { id: string; employeeCode: string; fullName: string } | null;
}

export function InvitesClient({
  callerRole,
  invites,
  workplaces,
  employees,
}: {
  callerRole: string;
  invites: InviteRow[];
  workplaces: Array<{ id: string; code: string; name: string }>;
  employees: Array<{ id: string; employeeCode: string; fullName: string }>;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("MANAGER");
  const [workplaceId, setWorkplaceId] = useState(workplaces[0]?.id ?? "");
  const [employeeId, setEmployeeId] = useState("");
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreatedLink(null);
    try {
      const res = await fetch("/api/v1/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          role,
          workplaceId: workplaceId || null,
          employeeId: employeeId || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        acceptPath?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to create invite.");
        return;
      }
      setCreatedLink(
        `${window.location.origin}${body.acceptPath ?? "/invites/accept"}`,
      );
      setEmail("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/v1/invites/${id}/revoke`, { method: "POST" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Invitations</h1>
        <p className="text-sm text-slate-600">
          Invite managers (scoped to a branch) or staff. Invite links carry a
          one-time token stored only as a SHA-256 hash.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900">Send invite</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              htmlFor="invite-email"
              className="block text-xs font-medium text-slate-700"
            >
              Email
            </label>
            <input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@example.com"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invite-role"
              className="block text-xs font-medium text-slate-700"
            >
              Role
            </label>
            <select
              id="invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="MANAGER">Manager (branch-scoped)</option>
              <option value="EMPLOYEE">Employee (self-only)</option>
              <option value="FIELD_REP">Field Rep (self-only)</option>
              <option value="HR_PAYROLL">HR / Payroll</option>
              <option value="FINANCE">Finance</option>
              {callerRole === "OWNER" && <option value="ADMIN">Admin</option>}
            </select>
          </div>

          <div>
            <label
              htmlFor="invite-branch"
              className="block text-xs font-medium text-slate-700"
            >
              Assigned branch (for scope)
            </label>
            <select
              id="invite-branch"
              value={workplaceId}
              onChange={(e) => setWorkplaceId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All branches</option>
              {workplaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="invite-emp"
              className="block text-xs font-medium text-slate-700"
            >
              Link staff profile (optional)
            </label>
            <select
              id="invite-emp"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">Auto-match by email</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} ({emp.employeeCode})
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
          >
            {error}
          </div>
        )}

        {createdLink && (
          <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
            <p className="font-medium">
              Invite created! Copy this one-time link:
            </p>
            <code className="mt-1 block break-all rounded bg-white px-2 py-1 font-mono text-xs">
              {createdLink}
            </code>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            Create invite link
          </button>
        </div>
      </form>

      <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Branch Scope</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invites.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  No invites yet.
                </td>
              </tr>
            ) : (
              invites.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 text-slate-900">{inv.email}</td>
                  <td className="px-4 py-3 text-xs font-medium text-slate-700">
                    {inv.role}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {inv.workplace?.name ?? "All branches"}
                  </td>
                  <td className="px-4 py-3 text-xs">{inv.status}</td>
                  <td className="px-4 py-3">
                    {inv.status === "PENDING" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRevoke(inv.id)}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Revoke
                      </button>
                    ) : (
                      "—"
                    )}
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
