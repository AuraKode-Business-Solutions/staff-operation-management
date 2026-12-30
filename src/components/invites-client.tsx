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

const ROLE_DESCRIPTIONS: Record<string, string> = {
  MANAGER: "Branch manager — sees only staff at their assigned location",
  EMPLOYEE: "Team member — sees only their own profile",
  FIELD_REP: "Field rep — sees only their own profile & visits",
  HR_PAYROLL: "HR & payroll — manages staff records & rules",
  FINANCE: "Finance — views staff for payment reconciliation",
  ADMIN: "Admin — manages locations, invites, and rules",
};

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
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreatedLink(null);
    setCopied(false);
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
        setError(
          body.error?.message ??
            "Could not create the invite link. Check the email and assigned location.",
        );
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

  async function handleCopy() {
    if (!createdLink) return;
    await navigator.clipboard.writeText(createdLink).catch(() => {});
    setCopied(true);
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">
            Invite your team
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Create a secure one-time sign-up link for a branch manager or team
            member. Only the invited email address can accept it.
          </p>
        </div>
        <a
          href="/help#getting-started"
          className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          How to use
        </a>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-4 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
      >
        <h2 className="text-base font-semibold text-slate-900">
          Create an invite link
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="invite-email"
              className="block text-sm font-medium text-slate-800"
            >
              Email address
            </label>
            <input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@yourbusiness.com"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invite-role"
              className="block text-sm font-medium text-slate-800"
            >
              What should they be able to access?
            </label>
            <select
              id="invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="MANAGER">Branch manager</option>
              <option value="EMPLOYEE">Team member (own profile only)</option>
              <option value="FIELD_REP">Field rep</option>
              <option value="HR_PAYROLL">HR &amp; payroll</option>
              <option value="FINANCE">Finance</option>
              {callerRole === "OWNER" && <option value="ADMIN">Admin</option>}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              {ROLE_DESCRIPTIONS[role] ?? ""}
            </p>
          </div>

          <div>
            <label
              htmlFor="invite-branch"
              className="block text-sm font-medium text-slate-800"
            >
              Assigned location
            </label>
            <select
              id="invite-branch"
              value={workplaceId}
              onChange={(e) => setWorkplaceId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All locations</option>
              {workplaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="invite-emp"
              className="block text-sm font-medium text-slate-800"
            >
              Link to staff profile (optional)
            </label>
            <select
              id="invite-emp"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Auto-match by email</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
          >
            {error}
          </div>
        )}

        {createdLink && (
          <div className="space-y-2 rounded-lg border border-teal-200 bg-teal-50 p-4 text-xs text-teal-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                Invite ready! Share this link (shown once):
              </p>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-[var(--accent)] shadow-sm ring-1 ring-teal-200"
              >
                {copied ? "Copied!" : "Copy link"}
              </button>
            </div>
            <code className="block break-all rounded-md bg-white px-3 py-2 font-mono text-xs">
              {createdLink}
            </code>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {busy ? "Creating..." : "Create invite link"}
          </button>
        </div>
      </form>

      {invites.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No invitations sent yet
          </p>
          <p className="mt-1 text-sm text-slate-600">
            When you create a link above and share it, you&apos;ll see whether
            it&apos;s waiting, accepted, or cancelled here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invites.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 text-slate-900">{inv.email}</td>
                  <td className="px-4 py-3 text-xs font-medium text-slate-700">
                    {inv.role}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {inv.workplace?.name ?? "All locations"}
                  </td>
                  <td className="px-4 py-3 text-xs">{inv.status}</td>
                  <td className="px-4 py-3 text-right">
                    {inv.status === "PENDING" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRevoke(inv.id)}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Cancel invite
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
