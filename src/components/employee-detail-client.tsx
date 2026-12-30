"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { StatusTag } from "@/components/editorial-ui";
import { IconCalendar, IconMail, IconMapPin, IconUsers } from "@/components/icons";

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

const EMPLOYMENT_LABELS: Record<string, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACT: "Contract",
  FIELD: "Field staff",
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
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
    <div className="w-full space-y-5">
      <div>
        <Link
          href="/employees"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline"
        >
          ← Back to Staff Directory
        </Link>
      </div>

      {/* Identity Header Banner */}
      <section className="keka-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#1E1B4B] text-[18px] font-bold text-white shadow-sm">
            {initials(employee.fullName)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--text-primary)] truncate">
                {employee.fullName}
              </h1>
              <StatusTag tone={employee.status === "ACTIVE" ? "ok" : "neutral"} dot>
                {employee.status === "ACTIVE" ? "Active" : "Inactive"}
              </StatusTag>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
              <span className="font-mono text-[var(--text-muted)]">
                {employee.employeeCode}
              </span>
              <span className="inline-flex items-center gap-1">
                <IconMapPin size={13} className="text-[var(--accent)]" />
                {employee.primaryWorkplace.name}
              </span>
              {employee.department && (
                <span className="inline-flex items-center gap-1">
                  <IconUsers size={13} className="text-[var(--text-muted)]" />
                  {employee.department.name}
                </span>
              )}
              <span className="inline-flex items-center gap-1 tnum">
                <IconCalendar size={13} className="text-[var(--text-muted)]" />
                Joined {employee.joinDate}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/rosters"
            className="inline-flex h-[36px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
          >
            Weekly roster
          </Link>
          <Link
            href="/attendance/review"
            className="inline-flex h-[36px] items-center rounded-[8px] bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[var(--accent)] hover:bg-[#E0E7FF]"
          >
            Attendance review
          </Link>
        </div>
      </section>

      {/* Main 2-column Staff Profile Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {/* Employment & Placement */}
          <section className="keka-card p-5 space-y-4">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
              Work &amp; placement
            </h2>
            <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Primary location
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                  {employee.primaryWorkplace.name}
                </dd>
                <dd className="font-mono text-[11px] text-[var(--text-muted)]">
                  {employee.primaryWorkplace.code}
                </dd>
              </div>
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Team / department
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                  {employee.department?.name ?? "Not assigned"}
                </dd>
              </div>
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Employment type
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                  {EMPLOYMENT_LABELS[employee.employmentType] ??
                    employee.employmentType}
                </dd>
              </div>
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Job title
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                  {employee.jobTitle ?? "Not set"}
                </dd>
              </div>
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Reports to
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                  {employee.manager ? employee.manager.fullName : "No manager assigned"}
                </dd>
                {employee.manager && (
                  <dd className="font-mono text-[11px] text-[var(--text-muted)]">
                    {employee.manager.employeeCode}
                  </dd>
                )}
              </div>
              <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Employment dates
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)] tnum">
                  {employee.joinDate}
                </dd>
                <dd className="text-[11px] text-[var(--text-muted)]">
                  {employee.exitDate ? `Exited ${employee.exitDate}` : "Currently active"}
                </dd>
              </div>
            </dl>
          </section>

          {/* Contact details */}
          <section className="keka-card p-5 space-y-4">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
              Contact details
            </h2>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--accent-soft)] text-[var(--accent)]">
                  <IconMail size={15} />
                </span>
                <div>
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Email address
                  </dt>
                  <dd className="mt-0.5 font-medium text-[var(--text-primary)] break-all">
                    {employee.email ?? "No email recorded"}
                  </dd>
                </div>
              </div>
              <div>
                <dt className="text-xs font-medium text-[var(--text-muted)]">
                  Phone number
                </dt>
                <dd className="mt-0.5 font-medium text-[var(--text-primary)] tnum">
                  {employee.phone ?? "No phone recorded"}
                </dd>
              </div>
            </dl>

            {employee.deactivationReason && (
              <div className="rounded-[9px] border border-[var(--err-border)] bg-[var(--err-bg)] p-3.5 text-xs text-[var(--err-text)]">
                <strong>Deactivated:</strong> {employee.deactivationReason}
                {employee.deactivatedAt ? ` (${employee.deactivatedAt.slice(0, 10)})` : ""}
              </div>
            )}
          </section>
        </div>

        {/* Right sticky Account & Access Lifecycle panel */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-5 min-w-0">
          <section className="keka-card p-5 space-y-3">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Sign-in account
            </h2>
            <div className="flex items-center justify-between rounded-[9px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Login linked
              </span>
              <StatusTag tone={employee.userLinked ? "ok" : "warn"} dot>
                {employee.userLinked ? "Linked" : "Not linked"}
              </StatusTag>
            </div>
            {!employee.userLinked && (
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                This profile exists for scheduling and attendance. Send an
                invite so they can sign in on their phone.
              </p>
            )}
            {!employee.userLinked && (
              <Link
                href="/invites"
                className="inline-flex h-[36px] w-full items-center justify-center rounded-[8px] bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                Invite to sign in
              </Link>
            )}
          </section>

          {canDeactivate && (
            <section className="keka-card p-5 space-y-3">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Access lifecycle
              </h2>
              {error && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
                >
                  {error}
                </div>
              )}

              {employee.status === "ACTIVE" ? (
                <form
                  onSubmit={(e) => void handleDeactivate(e)}
                  className="space-y-3"
                >
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    Deactivating revokes sign-in access for this business while
                    keeping attendance and leave history safely intact.
                  </p>
                  <div>
                    <label
                      htmlFor="deactivate-reason"
                      className="block text-xs font-semibold text-[var(--text-secondary)]"
                    >
                      Deactivation reason
                    </label>
                    <input
                      id="deactivate-reason"
                      required
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-[38px] w-full rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-4 text-xs font-semibold text-[var(--err-text)] hover:bg-[#FEE2E2] disabled:opacity-60 transition-colors"
                  >
                    Deactivate staff member
                  </button>
                </form>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Historical record is preserved. Linked membership and active
                    sessions for this organization are revoked.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReactivate()}
                    className="h-[38px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                  >
                    Reactivate staff
                  </button>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
