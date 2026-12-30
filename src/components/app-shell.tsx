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
  enabledCapabilities?: string[];
  children: ReactNode;
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Branch manager",
  HR_PAYROLL: "HR & payroll",
  FINANCE: "Finance",
  EMPLOYEE: "Team member",
  FIELD_REP: "Field rep",
};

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const canManageOrg =
    activeMembership.role === "OWNER" || activeMembership.role === "ADMIN";
  const canImport = canManageOrg || activeMembership.role === "HR_PAYROLL";
  const canViewAudit = canImport;
  const canManageRosters =
    canManageOrg ||
    activeMembership.role === "HR_PAYROLL" ||
    activeMembership.role === "MANAGER" ||
    activeMembership.role === "FINANCE";
  const canReviewAttendance =
    canManageOrg ||
    activeMembership.role === "HR_PAYROLL" ||
    activeMembership.role === "MANAGER";

  const navItems = [
    { href: "/portal", label: "Portal", show: true },
    { href: "/attendance", label: "Attendance", show: true },
    { href: "/leave", label: "Leave", show: true },
    { href: "/attendance/review", label: "Reviews", show: canReviewAttendance },
    { href: "/employees", label: "Staff", show: true },
    { href: "/rosters", label: "Rosters", show: canManageRosters },
    { href: "/schedule", label: "My Schedule", show: true },
    {
      href: "/workplaces",
      label: "Locations",
      show: canManageOrg || activeMembership.role === "MANAGER",
    },
    { href: "/policies", label: "Attendance Rules", show: true },
    { href: "/templates", label: "Business Presets", show: canManageOrg },
    { href: "/invites", label: "Invites", show: canManageOrg },
    { href: "/employees/import", label: "Import CSV", show: canImport },
    { href: "/settings", label: "Settings", show: canManageOrg },
    { href: "/audit", label: "History", show: canViewAudit },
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
        setSwitchError(
          body.error?.message ?? "Could not switch business. Please try again.",
        );
        return;
      }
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
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 md:hidden"
            >
              {mobileMenuOpen ? "Close" : "Menu"}
            </button>

            <Link
              href="/employees"
              className="whitespace-nowrap text-sm font-semibold tracking-tight text-slate-900 sm:text-base"
            >
              Staff Operations
            </Link>

            <div className="hidden min-w-0 items-center gap-2 sm:flex">
              <label htmlFor="org-switcher" className="sr-only">
                Active organization
              </label>
              <select
                id="org-switcher"
                aria-label="Active organization"
                disabled={switching}
                value={activeMembership.organizationId}
                onChange={(e) => void handleOrgSwitch(e.target.value)}
                className="max-w-[240px] truncate rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-900 focus:border-[var(--accent)] focus:outline-none"
              >
                {memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({ROLE_LABELS[m.role]})
                  </option>
                ))}
              </select>
              <Link
                href="/onboarding"
                className="whitespace-nowrap rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                + New business
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-sm">
            <div className="hidden text-right leading-tight sm:block">
              <p className="font-medium text-slate-900">{user.displayName}</p>
              <p className="text-xs text-slate-500">
                {ROLE_LABELS[activeMembership.role]}
                {activeMembership.workplaceName
                  ? ` · ${activeMembership.workplaceName}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="whitespace-nowrap rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:px-3"
            >
              Sign out
            </button>
          </div>
        </div>

        {/* Mobile org switcher bar */}
        <div className="border-t border-slate-100 px-4 py-2 sm:hidden">
          <select
            aria-label="Switch business"
            disabled={switching}
            value={activeMembership.organizationId}
            onChange={(e) => void handleOrgSwitch(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            {memberships.map((m) => (
              <option key={m.organizationId} value={m.organizationId}>
                {m.organizationName} ({ROLE_LABELS[m.role]})
              </option>
            ))}
          </select>
        </div>

        {/* Desktop navigation */}
        <nav
          aria-label="Primary navigation"
          className="mx-auto hidden max-w-6xl gap-1 border-t border-slate-100 px-4 py-1.5 sm:px-6 md:flex"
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

        {/* Mobile drawer navigation */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-slate-100 bg-white px-4 py-3 md:hidden"
          >
            <div className="mb-3 border-b border-slate-100 pb-2 text-xs text-slate-600">
              <p className="font-medium text-slate-900">{user.displayName}</p>
              <p>
                {ROLE_LABELS[activeMembership.role]}
                {activeMembership.workplaceName
                  ? ` · ${activeMembership.workplaceName}`
                  : ""}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {navItems.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== "/employees" && pathname.startsWith(item.href));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "rounded-md px-3 py-2 text-sm font-medium",
                      active
                        ? "bg-teal-50 text-[var(--accent)]"
                        : "text-slate-700 hover:bg-slate-100",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/onboarding"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700"
              >
                + New business
              </Link>
            </div>
          </nav>
        )}

        {switchError && (
          <div
            role="alert"
            className="mx-auto max-w-6xl px-4 pb-3 text-xs text-red-700 sm:px-6"
          >
            {switchError}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
