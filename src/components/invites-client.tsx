"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { StatusTag } from "@/components/editorial-ui";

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

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Branch manager",
  EMPLOYEE: "Team member",
  FIELD_REP: "Field rep",
  HR_PAYROLL: "HR & payroll",
  FINANCE: "Finance",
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

  const pendingCount = invites.filter((i) => i.status === "PENDING").length;

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Invite your team
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Create a secure one-time sign-up link for a branch manager or team
            member. Only the invited email address can accept it.
          </p>
        </div>
        <span className="rounded-[8px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] tnum">
          {pendingCount} pending · {invites.length} total
        </span>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left: Compact sticky invite form */}
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="lg:col-span-4 lg:sticky lg:top-20 keka-card p-5 space-y-4 min-w-0"
        >
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
            Create an invite link
          </h2>

          <div>
            <label
              htmlFor="invite-email"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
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
              className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invite-role"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              Access level
            </label>
            <select
              id="invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
            >
              <option value="MANAGER">Branch manager</option>
              <option value="EMPLOYEE">Team member (own profile only)</option>
              <option value="FIELD_REP">Field rep</option>
              <option value="HR_PAYROLL">HR &amp; payroll</option>
              <option value="FINANCE">Finance</option>
              {callerRole === "OWNER" && <option value="ADMIN">Admin</option>}
            </select>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {ROLE_DESCRIPTIONS[role] ?? ""}
            </p>
          </div>

          <div>
            <label
              htmlFor="invite-branch"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              Assigned location
            </label>
            <select
              id="invite-branch"
              value={workplaceId}
              onChange={(e) => setWorkplaceId(e.target.value)}
              className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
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
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              Link to staff profile (optional)
            </label>
            <select
              id="invite-emp"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
            >
              <option value="">Auto-match by email</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
            >
              {error}
            </div>
          )}

          {createdLink && (
            <div className="space-y-2 rounded-[9px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] p-3.5 text-xs text-[#312E81]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">Invite ready (shown once):</p>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="rounded-[6px] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--accent)] border border-[var(--color-brand-indigo-border)]"
                >
                  {copied ? "Copied!" : "Copy link"}
                </button>
              </div>
              <code className="block break-all rounded-[6px] bg-white px-2.5 py-2 font-mono text-[11px] border border-[var(--border)]">
                {createdLink}
              </code>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="h-[40px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {busy ? "Creating..." : "Create invite link"}
          </button>
        </form>

        {/* Right: Invitations ledger + role summary */}
        <section className="lg:col-span-8 space-y-5 min-w-0">
          {invites.length === 0 ? (
            <div className="keka-card border-dashed p-10 text-center">
              <p className="text-[15px] font-semibold text-[var(--text-primary)]">
                No invitations sent yet
              </p>
              <p className="mx-auto mt-1 max-w-md text-sm text-[var(--text-secondary)]">
                Use the form on the left to generate a one-time link. You&apos;ll
                be able to track waiting, accepted, and cancelled invites here.
              </p>
            </div>
          ) : (
            <div className="keka-card overflow-x-auto">
              <table className="min-w-full divide-y divide-[var(--border)] text-left text-[13px]">
                <thead className="bg-[var(--surface-subtle)] text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {invites.map((inv) => (
                    <tr
                      key={inv.id}
                      className="hover:bg-[var(--surface-subtle)]"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-[var(--text-primary)]">
                          {inv.email}
                        </p>
                        {inv.employee && (
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Linked to {inv.employee.fullName}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-[var(--text-secondary)]">
                        {ROLE_LABELS[inv.role] ?? inv.role}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                        {inv.workplace?.name ?? "All locations"}
                      </td>
                      <td className="px-4 py-3">
                        <StatusTag
                          tone={
                            inv.status === "ACCEPTED"
                              ? "ok"
                              : inv.status === "PENDING"
                                ? "warn"
                                : "neutral"
                          }
                          dot
                        >
                          {inv.status === "PENDING"
                            ? "Pending"
                            : inv.status === "ACCEPTED"
                              ? "Accepted"
                              : inv.status === "REVOKED"
                                ? "Cancelled"
                                : "Expired"}
                        </StatusTag>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {inv.status === "PENDING" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevoke(inv.id)}
                            className="text-xs font-semibold text-[var(--err-text)] hover:underline"
                          >
                            Cancel invite
                          </button>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Role permissions quick reference */}
          <div className="keka-card p-5">
            <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              Access guide
            </h3>
            <dl className="mt-3 grid gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-[8px] bg-[var(--surface-subtle)] p-3">
                <dt className="font-semibold text-[var(--text-primary)]">
                  Branch manager
                </dt>
                <dd className="mt-0.5 text-[var(--text-secondary)]">
                  Publishes schedules, reviews punches, and approves leave only
                  for their assigned location.
                </dd>
              </div>
              <div className="rounded-[8px] bg-[var(--surface-subtle)] p-3">
                <dt className="font-semibold text-[var(--text-primary)]">
                  Team member
                </dt>
                <dd className="mt-0.5 text-[var(--text-secondary)]">
                  Sees their own schedule, attendance history, leave balances,
                  and submits requests from any phone.
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>
    </div>
  );
}
