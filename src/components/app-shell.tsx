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

function getInitials(name: string): string {
  const cleaned = name.replace(/\([^)]*\)/g, "").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SO";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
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

  const groups = [
    {
      heading: "Start here",
      items: [
        { href: "/home", label: "Home", show: true },
        { href: "/portal", label: "Portal", show: true },
        { href: "/help", label: "How to use", show: true },
      ],
    },
    {
      heading: "Daily operations",
      items: [
        { href: "/attendance", label: "Attendance", show: true },
        { href: "/attendance/review", label: "Reviews", show: canReviewAttendance },
        { href: "/rosters", label: "Rosters", show: canManageRosters },
        { href: "/schedule", label: "My Schedule", show: true },
        { href: "/leave", label: "Leave", show: true },
        { href: "/kiosk/admin", label: "Kiosk", show: canReviewAttendance },
      ].filter((i) => i.show),
    },
    {
      heading: "People",
      items: [
        { href: "/employees", label: "Staff", show: true },
        { href: "/invites", label: "Invites", show: canManageOrg },
        { href: "/employees/import", label: "Import CSV", show: canImport },
      ].filter((i) => i.show),
    },
    {
      heading: "Setup & settings",
      items: [
        {
          href: "/workplaces",
          label: "Locations",
          show: canManageOrg || activeMembership.role === "MANAGER",
        },
        { href: "/policies", label: "Attendance Rules", show: true },
        { href: "/templates", label: "Business Presets", show: canManageOrg },
        { href: "/settings", label: "Settings", show: canManageOrg },
        { href: "/audit", label: "History", show: canViewAudit },
      ].filter((i) => i.show),
    },
  ].filter((g) => g.items.length > 0);

  const flatNavItems = groups.flatMap((g) => g.items);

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

  function isActivePath(href: string): boolean {
    if (href === "/attendance") {
      return pathname === "/attendance";
    }
    return pathname === href || (href !== "/employees" && pathname.startsWith(href));
  }

  const initials = getInitials(user.displayName);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--canvas-bg)] text-[var(--on-surface)]">
      {/* Persistent Desktop Navy Sidebar (#0A1A2D) */}
      <aside className="hidden lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col bg-sidebar-navy text-sidebar-on-navy border-r border-sidebar-navy-hover sticky top-0 h-screen">
        <div className="px-4 py-4 border-b border-sidebar-navy-hover flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-brand-primary flex items-center justify-center text-white font-bold text-sm shrink-0">
            SO
          </div>
          <Link href="/home" className="min-w-0">
            <div className="text-sm font-semibold text-sidebar-on-navy leading-tight truncate">
              Staff Operations
            </div>
            <div className="text-[11px] font-medium text-sidebar-muted truncate">
              {activeMembership.organizationName}
            </div>
          </Link>
        </div>

        {/* Active organization switcher */}
        <div className="px-3 py-3.5 border-b border-sidebar-navy-hover space-y-2">
          <label
            htmlFor="org-switcher"
            className="block text-[11px] font-semibold uppercase tracking-wide text-sidebar-muted px-1"
          >
            Active organization
          </label>
          <select
            id="org-switcher"
            aria-label="Active organization"
            disabled={switching}
            value={activeMembership.organizationId}
            onChange={(e) => void handleOrgSwitch(e.target.value)}
            className="w-full min-h-[38px] rounded-lg bg-sidebar-navy-hover border border-sidebar-muted/30 text-sidebar-on-navy text-xs font-medium px-2.5 focus:outline-none focus:ring-2 focus:ring-teal-accent"
          >
            {memberships.map((m) => (
              <option key={m.organizationId} value={m.organizationId}>
                {m.organizationName} ({ROLE_LABELS[m.role]})
              </option>
            ))}
          </select>
          <Link
            href="/onboarding"
            className="block rounded-lg border border-sidebar-muted/25 px-2.5 py-1.5 text-center text-xs font-medium text-sidebar-muted hover:bg-sidebar-navy-hover hover:text-sidebar-on-navy transition-colors"
          >
            + New business
          </Link>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex-1 px-2 py-2.5 flex flex-col gap-3 overflow-y-auto"
        >
          {groups.map((group) => (
            <div key={group.heading}>
              <div className="px-2.5 mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-sidebar-muted/80">
                {group.heading}
              </div>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = isActivePath(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center px-2.5 py-1 rounded-lg text-[13px] font-medium transition-colors border-l-2",
                          active
                            ? "bg-sidebar-navy-hover text-sidebar-on-navy border-teal-accent"
                            : "border-transparent text-sidebar-muted hover:bg-sidebar-navy-hover hover:text-sidebar-on-navy",
                        )}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-sidebar-navy-hover space-y-2.5">
          <div className="flex items-center gap-2.5 px-1">
            <div className="w-8 h-8 rounded-full bg-brand-primary text-white flex items-center justify-center text-xs font-semibold shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-sidebar-on-navy truncate">
                {user.displayName}
              </p>
              <p className="text-[11px] text-sidebar-muted truncate">
                {ROLE_LABELS[activeMembership.role]}
                {activeMembership.workplaceName
                  ? ` · ${activeMembership.workplaceName}`
                  : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full min-h-[36px] rounded-lg border border-sidebar-muted/30 px-3 py-1.5 text-xs font-medium text-sidebar-on-navy hover:bg-sidebar-navy-hover transition-colors"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Column — fluid wide workspace up to 1680px so 1440/1920px screens never look like a narrow phone */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-sidebar-navy text-sidebar-on-navy lg:bg-white/95 lg:text-slate-900 border-b border-sidebar-navy-hover lg:border-outline-soft backdrop-blur">
          <div className="flex w-full items-center justify-between gap-3 px-4 py-3 lg:px-8">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-sidebar-muted/30 px-2.5 text-xs font-semibold text-sidebar-on-navy hover:bg-sidebar-navy-hover lg:hidden"
              >
                {mobileMenuOpen ? "Close" : "Menu"}
              </button>
              <div className="hidden sm:flex lg:hidden w-8 h-8 rounded-lg bg-brand-primary items-center justify-center text-white font-bold text-xs shrink-0">
                SO
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate lg:text-slate-900">
                  {activeMembership.workplaceName ?? activeMembership.organizationName}
                </p>
                <p className="text-[11px] text-sidebar-muted lg:text-slate-500 truncate">
                  {activeMembership.organizationName} · {ROLE_LABELS[activeMembership.role]}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Link
                href="/help"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-sidebar-muted/30 lg:border-outline-soft px-2.5 py-1.5 text-xs font-semibold text-sidebar-on-navy lg:text-slate-700 hover:bg-sidebar-navy-hover lg:hover:bg-surface-container"
              >
                How to use
              </Link>
              <div className="text-right leading-tight hidden sm:block">
                <p className="text-xs font-semibold lg:text-slate-900">
                  {user.displayName}
                </p>
                <p className="text-[11px] text-sidebar-muted lg:text-slate-500 tabular-nums">
                  {new Date().toLocaleDateString("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="whitespace-nowrap rounded-lg border border-sidebar-muted/30 px-2.5 py-1.5 text-xs font-medium text-sidebar-on-navy hover:bg-sidebar-navy-hover lg:hidden"
              >
                Sign out
              </button>
            </div>
          </div>

          {memberships.length > 1 && (
            <div className="border-t border-sidebar-navy-hover px-4 py-2 lg:hidden">
              <select
                aria-label="Switch business"
                disabled={switching}
                value={activeMembership.organizationId}
                onChange={(e) => void handleOrgSwitch(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-sidebar-muted/30 bg-sidebar-navy-hover px-2.5 text-xs font-medium text-sidebar-on-navy"
              >
                {memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({ROLE_LABELS[m.role]})
                  </option>
                ))}
              </select>
            </div>
          )}

          {mobileMenuOpen && (
            <nav
              aria-label="Mobile navigation"
              className="border-t border-sidebar-navy-hover bg-sidebar-navy px-4 py-3 lg:hidden"
            >
              <div className="mb-3 border-b border-sidebar-navy-hover pb-2 text-xs text-sidebar-muted">
                <p className="font-semibold text-sidebar-on-navy">{user.displayName}</p>
                <p>
                  {ROLE_LABELS[activeMembership.role]}
                  {activeMembership.workplaceName
                    ? ` · ${activeMembership.workplaceName}`
                    : ""}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {flatNavItems.map((item) => {
                  const active = isActivePath(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={cn(
                        "rounded-lg px-3 py-2.5 text-sm font-medium",
                        active
                          ? "bg-sidebar-navy-hover text-teal-accent"
                          : "text-sidebar-on-navy hover:bg-sidebar-navy-hover",
                      )}
                    >
                      {item.label}
                    </Link>
                  );
                })}
                <Link
                  href="/onboarding"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg border border-sidebar-muted/30 px-3 py-2.5 text-sm font-medium text-sidebar-muted"
                >
                  + New business
                </Link>
              </div>
            </nav>
          )}

          {switchError && (
            <div
              role="alert"
              className="w-full px-4 pb-3 text-xs text-red-300 lg:text-red-700 lg:px-8"
            >
              {switchError}
            </div>
          )}
        </header>

        <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 py-5 pb-24 md:px-6 lg:px-8 lg:py-7 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Quick mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-20 grid grid-cols-4 border-t border-outline-soft bg-white px-2 py-1 lg:hidden"
      >
        {[
          { href: "/attendance", label: "Today", icon: "clock" },
          { href: "/schedule", label: "Schedule", icon: "calendar" },
          { href: "/leave", label: "Leave", icon: "leave" },
          { href: "/portal", label: "Me", icon: "user" },
        ].map((tab) => {
          const active = isActivePath(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-[48px] flex-col items-center justify-center rounded-lg text-[11px] font-semibold transition-colors",
                active ? "text-brand-primary" : "text-slate-500",
              )}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5 mb-0.5"
              >
                {tab.icon === "clock" && (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </>
                )}
                {tab.icon === "calendar" && (
                  <>
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </>
                )}
                {tab.icon === "leave" && (
                  <>
                    <path d="M9 11l3 3L22 4" />
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                  </>
                )}
                {tab.icon === "user" && (
                  <>
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 20c1.5-4 14.5-4 16 0" />
                  </>
                )}
              </svg>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
