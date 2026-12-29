"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import type { OrganizationRole } from "@prisma/client";

export interface ShellMembership {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: OrganizationRole;
  workplaceId: string | null;
  workplaceName: string | null;
}

export interface AppShellProps {
  user: {
    displayName: string;
    email: string;
  };
  activeMembership: ShellMembership;
  memberships: ShellMembership[];
  children: ReactNode;
}

export function AppShell({
  user,
  activeMembership,
  memberships,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const canManageOrg =
    activeMembership.role === "OWNER" || activeMembership.role === "ADMIN";
  const canImport = canManageOrg || activeMembership.role === "HR_PAYROLL";
  const canViewAudit = canImport;

  const navItems = [
    { href: "/employees", label: "Staff Directory", show: true },
    { href: "/employees/import", label: "CSV Import", show: canImport },
    { href: "/invites", label: "Invites", show: canManageOrg },
    { href: "/settings", label: "Organization & Branches", show: canManageOrg },
    { href: "/audit", label: "Audit Log", show: canViewAudit },
  ].filter((i) => i.show);

  async function handleOrgSwitch(nextOrgId: string) {
    if (nextOrgId === activeMembership.organizationId) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/v1/organizations/switch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: nextOrgId }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setSwitchError(body.error?.message ?? "Failed to switch organization.");
        return;
      }
      // Always redirect to /employees after switch so stale record URLs from prior org never linger.
      window.location.assign("/employees");
    } finally {
      setSwitching(false);
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-[var(--surface-subtle)]">
      <header className="border-b border-[var(--border)] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/employees"
              className="text-base font-semibold tracking-tight text-slate-900"
            >
              Staff Operations
            </Link>

            <div className="flex items-center gap-2">
              <label htmlFor="org-switcher" className="sr-only">
                Active organization
              </label>
              <select
                id="org-switcher"
                aria-label="Active organization"
                disabled={switching}
                value={activeMembership.organizationId}
                onChange={(e) => void handleOrgSwitch(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-900 focus:border-[var(--accent)] focus:outline-none"
              >
                {memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({m.role})
                  </option>
                ))}
              </select>
              <Link
                href="/onboarding"
                className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                + New Org
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <div className="text-right leading-tight">
              <p className="font-medium text-slate-900">{user.displayName}</p>
              <p className="text-xs text-slate-500">
                {activeMembership.role}
                {activeMembership.workplaceName
                  ? ` · ${activeMembership.workplaceName}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Sign out
            </button>
          </div>
        </div>

        <nav
          aria-label="Primary navigation"
          className="mx-auto flex max-w-6xl gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 sm:px-6"
        >
          {navItems.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/employees" && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-teal-50 text-[var(--accent)]"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {switchError && (
          <div
            role="alert"
            className="mx-auto max-w-6xl px-4 pb-3 text-xs text-red-700 sm:px-6"
          >
            {switchError}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
