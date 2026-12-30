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
      return (
        pathname === "/employees" ||
        (pathname.startsWith("/employees/") && !pathname.startsWith("/employees/import"))
      );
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
      {/* Desktop Smoked-Glass Midnight Teal Navigation Shell */}
      <div className="hidden lg:block lg:w-[244px] lg:shrink-0 shell-atmosphere sticky top-0 h-screen">
        <aside className="smoked-glass-rail flex h-full w-full flex-col text-[var(--color-shell-ink)]">
          {/* Brand identity */}
          <div className="px-4 py-4 border-b border-white/[0.09] flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[var(--radius-control)] bg-gradient-to-br from-[#0e8b7e] to-[#005951] border border-white/20 flex items-center justify-center text-white font-bold text-[11px] tracking-tight shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
              SO
            </div>
            <div className="min-w-0 leading-tight">
              <p className="text-[13px] font-semibold text-white tracking-[-0.01em] truncate">
                Staff Operations
              </p>
              <p className="text-[11px] text-[#93aba8] truncate">
                {activeMembership.organizationName}
              </p>
            </div>
          </div>

          {/* Organization Switcher */}
          <div className="px-3.5 py-3 border-b border-white/[0.09] space-y-2">
            <label
              htmlFor="org-switcher"
              className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8aa5a1]"
            >
              Active organization
            </label>
            <select
              id="org-switcher"
              aria-label="Active organization"
              disabled={switching}
              value={activeMembership.organizationId}
              onChange={(e) => void handleOrgSwitch(e.target.value)}
              className="shell-focus w-full min-h-[36px] rounded-[var(--radius-control)] border border-white/[0.16] bg-white/[0.07] px-2.5 text-xs font-medium text-white focus:border-[#4fd1c5] focus:outline-none disabled:opacity-60 [&>option]:bg-[#0c1f22] [&>option]:text-white"
            >
              {memberships.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName} ({ROLE_LABELS[m.role]})
                </option>
              ))}
            </select>
            <Link
              href="/onboarding"
              className="shell-focus flex items-center justify-center gap-1 rounded-[var(--radius-control)] border border-white/[0.10] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-[#b5cac6] hover:bg-white/[0.09] hover:text-white transition-colors"
            >
              <IconPlus size={12} />
              New business
            </Link>
          </div>

          {/* Navigation Groups */}
          <nav
            aria-label="Primary navigation"
            className="flex-1 px-2.5 py-3 flex flex-col gap-3.5 overflow-y-auto editorial-scroll"
          >
            {groups.map((group) => (
              <div key={group.heading}>
                <div className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#7c9793]">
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
                            "shell-focus relative flex items-center gap-2.5 px-2.5 py-1.5 rounded-[var(--radius-control)] text-[13px] transition-colors",
                            active
                              ? "bg-white/[0.11] border border-white/[0.14] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                              : "border border-transparent font-medium text-[#a9bfbc] hover:bg-white/[0.06] hover:text-white",
                          )}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r bg-[#4fd1c5]"
                            />
                          )}
                          <Icon
                            size={15}
                            className={
                              active
                                ? "text-[#4fd1c5] shrink-0"
                                : "text-[#809b97] shrink-0"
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

          {/* Signed-in user footer */}
          <div className="p-3 border-t border-white/[0.09] space-y-2.5">
            <div className="flex items-center gap-2.5 px-1">
              <div className="w-8 h-8 rounded-full bg-[#4fd1c5]/20 border border-[#4fd1c5]/40 text-[#99f6e4] flex items-center justify-center text-[11px] font-semibold shrink-0">
                {initials}
              </div>
              <div className="min-w-0 leading-tight">
                <p className="text-xs font-semibold text-white truncate">
                  {user.displayName}
                </p>
                <p className="text-[11px] text-[#93aba8] truncate">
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
              className="shell-focus flex w-full min-h-[34px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-white/[0.12] bg-white/[0.05] px-3 py-1 text-xs font-medium text-[#c5d7d4] hover:bg-white/[0.10] hover:text-white transition-colors"
            >
              <IconLogOut size={13} />
              Sign out
            </button>
          </div>
        </aside>
      </div>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Smoked-Glass Top Bar */}
        <header className="sticky top-0 z-30 shell-atmosphere">
          <div className="smoked-glass-topbar flex w-full items-center justify-between gap-3 px-4 py-2.5 lg:px-8">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="shell-focus inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-[var(--radius-control)] border border-white/[0.14] bg-white/[0.06] text-white hover:bg-white/[0.12] lg:hidden"
              >
                {mobileMenuOpen ? <IconX size={18} /> : <IconMenu size={18} />}
              </button>
              <div className="hidden sm:flex lg:hidden w-7 h-7 rounded-[var(--radius-control)] bg-[#007a6e] border border-white/20 items-center justify-center text-white font-bold text-[11px] shrink-0">
                SO
              </div>
              <div className="min-w-0 leading-tight">
                <p className="text-[13px] font-semibold text-white truncate">
                  {activeMembership.workplaceName ?? activeMembership.organizationName}
                </p>
                <p className="text-[11px] text-[#9cb5b1] truncate tnum">
                  {activeMembership.organizationName} · {ROLE_LABELS[activeMembership.role]} · {todayLabel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                href="/help"
                className="shell-focus hidden sm:inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-white/[0.14] bg-white/[0.07] px-3 py-1.5 text-xs font-medium text-[#e2efed] hover:bg-white/[0.13] hover:text-white transition-colors"
              >
                <IconHelp size={14} className="text-[#4fd1c5]" />
                How to use
              </Link>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="shell-focus inline-flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-control)] border border-white/[0.14] bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-[#e2efed] hover:bg-white/[0.12] lg:hidden"
              >
                <IconLogOut size={13} />
                Sign out
              </button>
            </div>
          </div>

          {memberships.length > 1 && (
            <div className="border-t border-white/[0.08] bg-[#0c1f22]/90 px-4 py-2 lg:hidden">
              <select
                aria-label="Switch business"
                disabled={switching}
                value={activeMembership.organizationId}
                onChange={(e) => void handleOrgSwitch(e.target.value)}
                className="shell-focus w-full min-h-[36px] rounded-[var(--radius-control)] border border-white/[0.16] bg-white/[0.08] px-2.5 text-xs font-medium text-white [&>option]:bg-[#0c1f22] [&>option]:text-white"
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
              className="border-t border-white/[0.10] bg-[#0b1d20]/95 backdrop-blur-xl px-4 py-3 lg:hidden"
            >
              <div className="mb-3 flex items-center justify-between border-b border-white/[0.10] pb-2 text-xs">
                <div>
                  <p className="font-semibold text-white">{user.displayName}</p>
                  <p className="text-[#93aba8]">
                    {ROLE_LABELS[activeMembership.role]}
                    {activeMembership.workplaceName
                      ? ` · ${activeMembership.workplaceName}`
                      : ""}
                  </p>
                </div>
                <Link
                  href="/onboarding"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-[var(--radius-control)] border border-white/[0.14] bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white"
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
                          ? "border-white/[0.16] bg-white/[0.12] font-semibold text-white"
                          : "border-transparent text-[#a9bfbc] hover:bg-white/[0.06]",
                      )}
                    >
                      <Icon
                        size={14}
                        className={active ? "text-[#4fd1c5]" : "text-[#809b97]"}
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

        <main className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-5 pb-24 lg:px-8 lg:py-7 lg:pb-10 min-w-0">
          {children}
        </main>
      </div>

      {/* Smoked-Glass Mobile Bottom Navigation */}
      <nav
        aria-label="Quick navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-white/[0.12] bg-[#0a1a1d]/92 backdrop-blur-xl lg:hidden"
      >
        <div className="grid grid-cols-4 gap-0.5 px-1.5 py-1.5">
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
                  "shell-focus flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[var(--radius-control)] text-[11px] font-semibold transition-colors",
                  active
                    ? "bg-white/[0.12] text-white"
                    : "text-[#8ea8a4] hover:bg-white/[0.06]",
                )}
              >
                <Icon
                  size={17}
                  className={active ? "text-[#4fd1c5]" : "text-[#7c9793]"}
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
