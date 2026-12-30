"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ComponentType, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import type { OrganizationRole } from "@prisma/client";
import {
  IconCalendar,
  IconCalendarCheck,
  IconClock,
  IconHelp,
  IconHistory,
  IconHome,
  IconInbox,
  IconLayers,
  IconLogOut,
  IconMail,
  IconMapPin,
  IconMenu,
  IconPlus,
  IconPortal,
  IconSettings,
  IconSliders,
  IconSun,
  IconTablet,
  IconUpload,
  IconUsers,
  IconX,
} from "@/components/icons";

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

interface NavItem {
  href: string;
  label: string;
  show: boolean;
  Icon: ComponentType<{ size?: number; className?: string }>;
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

  const groups: Array<{ heading: string; items: NavItem[] }> = [
    {
      heading: "Workspace",
      items: [
        { href: "/home", label: "Home", show: true, Icon: IconHome },
        { href: "/portal", label: "Portal", show: true, Icon: IconPortal },
        { href: "/help", label: "How to use", show: true, Icon: IconHelp },
      ],
    },
    {
      heading: "Operations",
      items: (
        [
          { href: "/attendance", label: "Attendance", show: true, Icon: IconClock },
          {
            href: "/attendance/review",
            label: "Reviews",
            show: canReviewAttendance,
            Icon: IconInbox,
          },
          {
            href: "/rosters",
            label: "Rosters",
            show: canManageRosters,
            Icon: IconCalendar,
          },
          {
            href: "/schedule",
            label: "My Schedule",
            show: true,
            Icon: IconCalendarCheck,
          },
          { href: "/leave", label: "Leave", show: true, Icon: IconSun },
          {
            href: "/kiosk/admin",
            label: "Kiosk",
            show: canReviewAttendance,
            Icon: IconTablet,
          },
        ] as NavItem[]
      ).filter((i) => i.show),
    },
    {
      heading: "People",
      items: (
        [
          { href: "/employees", label: "Staff", show: true, Icon: IconUsers },
          {
            href: "/invites",
            label: "Invites",
            show: canManageOrg,
            Icon: IconMail,
          },
          {
            href: "/employees/import",
            label: "Import CSV",
            show: canImport,
            Icon: IconUpload,
          },
        ] as NavItem[]
      ).filter((i) => i.show),
    },
    {
      heading: "Configuration",
      items: (
        [
          {
            href: "/workplaces",
            label: "Locations",
            show: canManageOrg || activeMembership.role === "MANAGER",
            Icon: IconMapPin,
          },
          {
            href: "/policies",
            label: "Attendance Rules",
            show: true,
            Icon: IconSliders,
          },
          {
            href: "/templates",
            label: "Business Presets",
            show: canManageOrg,
            Icon: IconLayers,
          },
          {
            href: "/settings",
            label: "Settings",
            show: canManageOrg,
            Icon: IconSettings,
          },
          {
            href: "/audit",
            label: "History",
            show: canViewAudit,
            Icon: IconHistory,
          },
        ] as NavItem[]
      ).filter((i) => i.show),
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
        setSwitchError(body.error?.message ?? "Failed to switch organization.");
        return;
      }
      router.refresh();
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
    if (href === "/employees") {
      return pathname === "/employees" || (pathname.startsWith("/employees/") && !pathname.startsWith("/employees/import"));
    }
    if (href === "/attendance") {
      return pathname === "/attendance";
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const initials = getInitials(user.displayName);
  const todayLabel = new Date().toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const bottomTabs = [
    { href: "/attendance", label: "Today", Icon: IconClock },
    { href: "/schedule", label: "Schedule", Icon: IconCalendarCheck },
    { href: "/leave", label: "Leave", Icon: IconSun },
    { href: "/portal", label: "Me", Icon: IconPortal },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--canvas-bg)] text-[var(--text-primary)]">
      {/* Desktop Warm Stone Rail */}
      <aside className="hidden lg:flex lg:w-[236px] lg:shrink-0 lg:flex-col bg-[var(--rail-bg)] border-r border-[var(--rail-border)] sticky top-0 h-screen">
        {/* Brand mark */}
        <div className="px-4 py-4 border-b border-[var(--rail-border)] flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-[var(--radius-control)] bg-[var(--accent)] flex items-center justify-center text-white font-bold text-[11px] tracking-tight shrink-0">
            SO
          </div>
          <div className="min-w-0 leading-tight">
            <p className="text-[13px] font-semibold text-[var(--text-primary)] tracking-[-0.01em] truncate">
              Staff Operations
            </p>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {activeMembership.organizationName}
            </p>
          </div>
        </div>

        {/* Active organization switcher */}
        <div className="px-3.5 py-3 border-b border-[var(--rail-border)] space-y-2">
          <label
            htmlFor="org-switcher"
            className="block text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]"
          >
            Active organization
          </label>
          <select
            id="org-switcher"
            aria-label="Active organization"
            disabled={switching}
            value={activeMembership.organizationId}
            onChange={(e) => void handleOrgSwitch(e.target.value)}
            className="w-full min-h-[34px] rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
          >
            {memberships.map((m) => (
              <option key={m.organizationId} value={m.organizationId}>
                {m.organizationName} ({ROLE_LABELS[m.role]})
              </option>
            ))}
          </select>
          <Link
            href="/onboarding"
            className="flex items-center justify-center gap-1 rounded-[var(--radius-control)] border border-[var(--rail-border)] bg-transparent px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--rail-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <IconPlus size={12} />
            New business
          </Link>
        </div>

        {/* Nav groups */}
        <nav
          aria-label="Primary navigation"
          className="flex-1 px-2.5 py-3 flex flex-col gap-3.5 overflow-y-auto editorial-scroll"
        >
          {groups.map((group) => (
            <div key={group.heading}>
              <div className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                {group.heading}
              </div>
              <ul className="flex flex-col gap-0.5">
                {group.items.map(({ href, label, Icon }) => {
                  const active = isActivePath(href);
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex items-center gap-2.5 px-2.5 py-1.5 rounded-[var(--radius-control)] text-[13px] transition-colors",
                          active
                            ? "bg-[var(--surface)] font-semibold text-[var(--color-teal-ink)] border border-[var(--border)] shadow-[0_1px_1px_rgba(24,35,33,0.03)]"
                            : "font-medium text-[var(--text-secondary)] border border-transparent hover:bg-[var(--rail-hover)] hover:text-[var(--text-primary)]",
                        )}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[var(--accent)]"
                          />
                        )}
                        <Icon
                          size={15}
                          className={
                            active
                              ? "text-[var(--accent)] shrink-0"
                              : "text-[var(--text-muted)] shrink-0"
                          }
                        />
                        <span className="truncate">{label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Signed-in footer */}
        <div className="p-3 border-t border-[var(--rail-border)] space-y-2">
          <div className="flex items-center gap-2.5 px-1">
            <div className="w-7 h-7 rounded-full bg-[var(--accent-soft)] border border-[var(--color-teal-border)] text-[var(--color-teal-ink)] flex items-center justify-center text-[11px] font-semibold shrink-0">
              {initials}
            </div>
            <div className="min-w-0 leading-tight">
              <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {user.displayName}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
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
            className="flex w-full min-h-[34px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] transition-colors"
          >
            <IconLogOut size={13} />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar — warm editorial hairline */}
        <header className="sticky top-0 z-20 bg-[var(--surface)]/95 border-b border-[var(--border)] backdrop-blur-sm">
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5 lg:px-8">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] lg:hidden"
              >
                {mobileMenuOpen ? <IconX size={18} /> : <IconMenu size={18} />}
              </button>
              <div className="hidden sm:flex lg:hidden w-7 h-7 rounded-[var(--radius-control)] bg-[var(--accent)] items-center justify-center text-white font-bold text-[11px] shrink-0">
                SO
              </div>
              <div className="min-w-0 leading-tight">
                <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                  {activeMembership.workplaceName ?? activeMembership.organizationName}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] truncate tnum">
                  {activeMembership.organizationName} · {ROLE_LABELS[activeMembership.role]} · {todayLabel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                href="/help"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors"
              >
                <IconHelp size={14} />
                How to use
              </Link>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] lg:hidden"
              >
                <IconLogOut size={13} />
                Sign out
              </button>
            </div>
          </div>

          {memberships.length > 1 && (
            <div className="border-t border-[var(--border)] bg-[var(--rail-bg)] px-4 py-2 lg:hidden">
              <select
                aria-label="Switch business"
                disabled={switching}
                value={activeMembership.organizationId}
                onChange={(e) => void handleOrgSwitch(e.target.value)}
                className="w-full min-h-[36px] rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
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
              className="border-t border-[var(--rail-border)] bg-[var(--rail-bg)] px-4 py-3 lg:hidden"
            >
              <div className="mb-3 flex items-center justify-between border-b border-[var(--rail-border)] pb-2 text-xs">
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">{user.displayName}</p>
                  <p className="text-[var(--text-muted)]">
                    {ROLE_LABELS[activeMembership.role]}
                    {activeMembership.workplaceName
                      ? ` · ${activeMembership.workplaceName}`
                      : ""}
                  </p>
                </div>
                <Link
                  href="/onboarding"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                >
                  + New business
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {flatNavItems.map(({ href, label, Icon }) => {
                  const active = isActivePath(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={cn(
                        "flex min-h-[42px] items-center gap-2 rounded-[var(--radius-control)] border px-3 text-xs font-medium",
                        active
                          ? "border-[var(--border)] bg-[var(--surface)] font-semibold text-[var(--color-teal-ink)]"
                          : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--rail-hover)]",
                      )}
                    >
                      <Icon
                        size={14}
                        className={active ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}
                      />
                      <span className="truncate">{label}</span>
                    </Link>
                  );
                })}
              </div>
            </nav>
          )}
        </header>

        {switchError && (
          <div className="mx-auto w-full max-w-[1680px] px-4 pt-3 lg:px-8">
            <div className="rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]">
              {switchError}
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-6 pb-24 lg:px-8 lg:py-7 lg:pb-10 min-w-0">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Quick navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm lg:hidden"
      >
        <div className="grid grid-cols-4 gap-0.5 px-1.5 py-1">
          {bottomTabs.map(({ href, label, Icon }) => {
            const active =
              href === "/attendance"
                ? pathname === "/attendance"
                : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[var(--radius-control)] text-[11px] font-semibold transition-colors",
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--color-teal-ink)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]",
                )}
              >
                <Icon
                  size={17}
                  className={active ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}
                />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
