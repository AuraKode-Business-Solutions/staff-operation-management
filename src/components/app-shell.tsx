"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ComponentType, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { cn } from "@/lib/utils";
import {
  LiveInboxProvider,
  formatBadgeCount,
  formatInboxAriaLabel,
  useInboxContext,
} from "@/components/use-live-inbox";
import type { OrganizationRole } from "@prisma/client";
import {
  IconCalendar,
  IconCalendarCheck,
  IconClock,
  IconHelp,
  IconHome,
  IconInbox,
  IconLogOut,
  IconMapPin,
  IconMenu,
  IconPlus,
  IconPortal,
  IconSettings,
  IconSun,
  IconTablet,
  IconUsers,
  IconWallet,
  IconX,
} from "@/components/icons";

export interface ShellMembership {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: OrganizationRole;
  workplaceId: string | null;
  workplaceName: string | null;
  hasLinkedEmployee?: boolean;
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
  MANAGER: "Manager",
  HR_PAYROLL: "HR",
  FINANCE: "Finance",
  EMPLOYEE: "Employee",
  FIELD_REP: "Field rep",
};

function getInitials(name: string): string {
  const cleaned = name.replace(/\([^)]*\)/g, "").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SO";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

interface RailItem {
  href: string;
  label: string;
  show: boolean;
  Icon: ComponentType<{ size?: number; className?: string }>;
}

export function AppShell({
  user,
  activeMembership,
  memberships,
  enabledCapabilities = [],
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");

  const canManageOrg =
    activeMembership.role === "OWNER" || activeMembership.role === "ADMIN";
  const canManageRosters =
    canManageOrg ||
    activeMembership.role === "HR_PAYROLL" ||
    activeMembership.role === "MANAGER" ||
    activeMembership.role === "FINANCE";
  const canReviewAttendance =
    canManageOrg ||
    activeMembership.role === "HR_PAYROLL" ||
    activeMembership.role === "MANAGER";

  const canAccessPayroll =
    canManageOrg ||
    activeMembership.role === "HR_PAYROLL" ||
    activeMembership.role === "FINANCE";
  const fieldEnabled = enabledCapabilities.includes("field_sales");
  const canManageField =
    fieldEnabled &&
    (canManageOrg ||
      activeMembership.role === "HR_PAYROLL" ||
      activeMembership.role === "FINANCE" ||
      activeMembership.role === "MANAGER");
  const hasLinkedEmployee = Boolean(activeMembership.hasLinkedEmployee);
  const canViewMyVisits =
    fieldEnabled &&
    (activeMembership.role === "FIELD_REP" || hasLinkedEmployee);
  const canViewPersonalPay =
    hasLinkedEmployee &&
    (activeMembership.role === "EMPLOYEE" ||
      activeMembership.role === "FIELD_REP" ||
      activeMembership.role === "MANAGER" ||
      canAccessPayroll);

  const railItems: RailItem[] = (
    [
      { href: "/home", label: "Home", show: true, Icon: IconHome },
      { href: "/portal", label: "Me", show: true, Icon: IconPortal },
      { href: "/attendance", label: "Clock", show: true, Icon: IconClock },
      {
        href: "/attendance/review",
        label: "Inbox",
        show: canReviewAttendance,
        Icon: IconInbox,
      },
      {
        href: "/rosters",
        label: "Rosters",
        show: canManageRosters,
        Icon: IconCalendar,
      },
      { href: "/leave", label: "Leave", show: true, Icon: IconSun },
      {
        href: "/payroll",
        label: "Payroll",
        show: canAccessPayroll,
        Icon: IconWallet,
      },
      {
        href: "/my-pay",
        label: "My Pay",
        show: canViewPersonalPay,
        Icon: IconWallet,
      },
      {
        href: "/field",
        label: "Field",
        show: canManageField,
        Icon: IconMapPin,
      },
      {
        href: "/visits",
        label: "Visits",
        show: canViewMyVisits && !canManageField,
        Icon: IconMapPin,
      },
      { href: "/employees", label: "Team", show: true, Icon: IconUsers },
      {
        href: "/kiosk/admin",
        label: "Kiosk",
        show: canReviewAttendance,
        Icon: IconTablet,
      },
      {
        href: "/workplaces",
        label: "Sites",
        show: canManageOrg || activeMembership.role === "MANAGER",
        Icon: IconMapPin,
      },
      {
        href: "/settings",
        label: "Setup",
        show: canManageOrg,
        Icon: IconSettings,
      },
    ] as RailItem[]
  ).filter((i) => i.show);

  const mobileLinks = [
    ...railItems,
    ...(canViewMyVisits && canManageField
      ? [{ href: "/visits", label: "My Visits", show: true, Icon: IconMapPin }]
      : []),
    { href: "/schedule", label: "My Schedule", show: true, Icon: IconCalendarCheck },
    { href: "/help", label: "How to use", show: true, Icon: IconHelp },
  ];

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
    if (signingOut) return;
    setSigningOut(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok && res.status !== 401) {
        setSwitchError("Could not sign out right now. Please try again.");
        setSigningOut(false);
        return;
      }
      // Hard navigation cleanly closes any open SSE stream and resets cached router state.
      window.location.assign("/sign-in");
    } catch {
      setSwitchError("Could not reach the server to sign out. Please try again.");
      setSigningOut(false);
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const q = globalSearch.trim();
    router.push(q ? `/employees?q=${encodeURIComponent(q)}` : "/employees");
  }

  function isActivePath(href: string): boolean {
    if (href === "/employees") {
      return pathname === "/employees" || pathname.startsWith("/employees/");
    }
    if (href === "/attendance") return pathname === "/attendance";
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const initials = getInitials(user.displayName);

  const bottomTabs = canReviewAttendance
    ? [
        { href: "/home", label: "Home", Icon: IconHome },
        { href: "/attendance/review", label: "Inbox", Icon: IconInbox },
        { href: "/leave", label: "Leave", Icon: IconSun },
        {
          href: canAccessPayroll ? "/payroll" : canViewPersonalPay ? "/my-pay" : "/rosters",
          label: canAccessPayroll ? "Payroll" : canViewPersonalPay ? "My Pay" : "Rosters",
          Icon: canAccessPayroll || canViewPersonalPay ? IconWallet : IconCalendar,
        },
      ]
    : activeMembership.role === "FIELD_REP" && fieldEnabled
      ? [
          { href: "/visits", label: "My Visits", Icon: IconMapPin },
          { href: "/attendance", label: "Today", Icon: IconClock },
          { href: "/leave", label: "Leave", Icon: IconSun },
          {
            href: canViewPersonalPay ? "/my-pay" : "/portal",
            label: canViewPersonalPay ? "My Pay" : "Me",
            Icon: canViewPersonalPay ? IconWallet : IconPortal,
          },
        ]
      : [
          { href: "/home", label: "Home", Icon: IconHome },
          { href: "/attendance", label: "Today", Icon: IconClock },
          { href: "/leave", label: "Leave", Icon: IconSun },
          {
            href: canViewPersonalPay ? "/my-pay" : "/portal",
            label: canViewPersonalPay ? "My Pay" : "Me",
            Icon: canViewPersonalPay ? IconWallet : IconPortal,
          },
        ];

  return (
    <LiveInboxProvider
      key={`${activeMembership.organizationId}:${activeMembership.role}:${activeMembership.workplaceId ?? "all"}`}
      enabled={canReviewAttendance || activeMembership.role === "OWNER" || activeMembership.role === "ADMIN" || activeMembership.role === "MANAGER" || activeMembership.role === "HR_PAYROLL"}
      organizationId={activeMembership.organizationId}
    >
      <AppShellFrame
        user={user}
        activeMembership={activeMembership}
        memberships={memberships}
        railItems={railItems}
        mobileLinks={mobileLinks}
        bottomTabs={bottomTabs}
        isActivePath={isActivePath}
        initials={initials}
        globalSearch={globalSearch}
        setGlobalSearch={setGlobalSearch}
        handleSearchSubmit={handleSearchSubmit}
        handleOrgSwitch={handleOrgSwitch}
        handleSignOut={handleSignOut}
        switching={switching}
        signingOut={signingOut}
        switchError={switchError}
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        canManageOrg={canManageOrg}
      >
        {children}
      </AppShellFrame>
    </LiveInboxProvider>
  );
}

function AppShellFrame(props: {
  user: { displayName: string; email: string };
  activeMembership: ShellMembership;
  memberships: ShellMembership[];
  railItems: RailItem[];
  mobileLinks: RailItem[];
  bottomTabs: Array<{ href: string; label: string; Icon: (p: { size?: number; className?: string }) => ReactNode }>;
  isActivePath: (href: string) => boolean;
  initials: string;
  globalSearch: string;
  setGlobalSearch: (v: string) => void;
  handleSearchSubmit: (e: FormEvent) => void;
  handleOrgSwitch: (id: string) => Promise<void>;
  handleSignOut: () => Promise<void>;
  switching: boolean;
  signingOut: boolean;
  switchError: string | null;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: Dispatch<SetStateAction<boolean>>;
  canManageOrg: boolean;
  children: ReactNode;
}) {
  const {
    user,
    activeMembership,
    memberships,
    railItems,
    mobileLinks,
    bottomTabs,
    isActivePath,
    initials,
    globalSearch,
    setGlobalSearch,
    handleSearchSubmit,
    handleOrgSwitch,
    handleSignOut,
    switching,
    signingOut,
    switchError,
    mobileMenuOpen,
    setMobileMenuOpen,
    canManageOrg,
    children,
  } = props;
  const { unreadCount } = useInboxContext();
  const badgeText = formatBadgeCount(unreadCount);
  const inboxAriaLabel = formatInboxAriaLabel(unreadCount);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--canvas-bg)] text-[var(--text-primary)]">
      {/* Keka-Inspired Slim Royal Indigo Vertical Rail (84px) */}
      <aside
        aria-label="Primary navigation"
        className="hidden lg:flex lg:w-[82px] lg:shrink-0 lg:flex-col items-center keka-rail py-3.5 sticky top-0 h-screen z-30"
      >
        {/* Brand emblem */}
        <Link
          href="/home"
          title="Staff Operations"
          className="mb-4 flex h-10 w-10 items-center justify-center rounded-[11px] bg-gradient-to-br from-[#6366F1] to-[#4338CA] text-white font-bold text-[13px] tracking-tight shadow-[0_6px_16px_-4px_rgba(79,70,229,0.65),inset_0_1px_0_rgba(255,255,255,0.3)] hover:scale-[1.03] transition-transform"
        >
          SO
        </Link>

        {/* Icon + stacked micro-label items */}
        <nav className="flex-1 w-full px-1.5 flex flex-col items-center gap-1 overflow-y-auto">
          {railItems.map(({ href, label, Icon }) => {
            const active = isActivePath(href);
            const isInbox = href === "/attendance/review";
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                aria-label={isInbox ? inboxAriaLabel : undefined}
                data-testid={isInbox ? "nav-inbox-desktop" : undefined}
                className={cn(
                  "group relative flex w-full flex-col items-center justify-center gap-1 rounded-[10px] py-2 px-1 transition-all",
                  active
                    ? "bg-white text-[#312E81] shadow-[0_4px_12px_rgba(15,12,48,0.28)]"
                    : "text-[#C7D2FE] hover:bg-white/[0.10] hover:text-white",
                )}
              >
                <span className="relative flex items-center justify-center">
                  <Icon
                    size={18}
                    className={active ? "text-[#4F46E5]" : "text-[#A5B4FC] group-hover:text-white"}
                  />
                  {isInbox && badgeText && (
                    <span
                      data-testid="inbox-badge-desktop"
                      aria-hidden="true"
                      className="absolute -right-3 -top-2 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-[#1E1B4B] tnum"
                    >
                      {badgeText}
                    </span>
                  )}
                </span>
                <span
                  className={cn(
                    "text-[10.5px] leading-none tracking-[0.01em]",
                    active ? "font-semibold" : "font-medium",
                  )}
                >
                  {label}
                </span>
              </Link>
            );
          })}
        </nav>

        {/* Bottom utility icons */}
        <div className="mt-2 flex flex-col items-center gap-1.5 border-t border-white/10 pt-3 w-full px-1.5">
          <Link
            href="/help"
            title="How to use"
            className="flex w-full flex-col items-center justify-center gap-1 rounded-[10px] py-2 text-[#C7D2FE] hover:bg-white/[0.10] hover:text-white transition-colors"
          >
            <IconHelp size={17} />
            <span className="text-[10px] font-medium leading-none">Help</span>
          </Link>
          <button
            type="button"
            title="Sign out"
            aria-label="Sign out"
            data-testid="sidebar-sign-out"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="flex w-full flex-col items-center justify-center gap-1 rounded-[10px] py-2 text-[#C7D2FE] hover:bg-white/[0.12] hover:text-white transition-colors disabled:opacity-50"
          >
            <IconLogOut size={16} />
            <span className="text-[10px] font-medium leading-none">
              {signingOut ? "…" : "Exit"}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sleek Pure White Global Search & Action Top Bar */}
        <header className="sticky top-0 z-20 h-[60px] bg-white/95 backdrop-blur-md border-b border-[#E6E8F0] px-4 lg:px-6 flex items-center justify-between gap-3">
          {/* Left: Org switcher + mobile menu */}
          <div className="flex flex-1 md:flex-none items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[#E6E8F0] bg-[#F8F9FC] text-[#111827]"
            >
              {mobileMenuOpen ? <IconX size={18} /> : <IconMenu size={18} />}
            </button>

            <div className="lg:hidden flex h-8 w-8 items-center justify-center rounded-[8px] bg-gradient-to-br from-[#4F46E5] to-[#312E81] text-white font-bold text-[11px] shrink-0">
              SO
            </div>

            <select
              id="org-switcher"
              aria-label="Active organization"
              disabled={switching}
              value={activeMembership.organizationId}
              onChange={(e) => void handleOrgSwitch(e.target.value)}
              className="h-[36px] min-w-0 flex-1 sm:flex-none sm:max-w-[240px] truncate rounded-[8px] border border-[#E0E4F0] bg-[#F8F9FC] px-2.5 sm:px-3 text-[12px] sm:text-[13px] font-semibold text-[#1E1B4B] hover:border-[#C7D2FE] focus:border-[#4F46E5] focus:outline-none disabled:opacity-60"
            >
              {memberships.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName} ({ROLE_LABELS[m.role]})
                </option>
              ))}
            </select>
          </div>

          {/* Center: Keka-style Global Search */}
          <form
            onSubmit={handleSearchSubmit}
            className="hidden md:flex flex-1 max-w-[420px] items-center relative"
          >
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute left-3 text-[#9CA3AF] pointer-events-none"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              placeholder="Search employees, shifts, or branches…"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              className="h-[36px] w-full rounded-[9px] border border-[#E6E8F0] bg-[#F4F5F9] pl-9 pr-12 text-[13px] text-[#111827] placeholder:text-[#6B7280] focus:bg-white focus:border-[#4F46E5] focus:outline-none transition-colors"
            />
            <span className="pointer-events-none absolute right-2.5 rounded-[5px] border border-[#E0E4F0] bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6B7280]">
              ⌘K
            </span>
          </form>

          {/* Right: Quick actions + user chip */}
          <div className="flex items-center gap-2 shrink-0">
            {canManageOrg && (
              <Link
                href="/employees"
                title="Add staff"
                className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-[9px] border border-[#E6E8F0] bg-white text-[#4F46E5] hover:bg-[#EEF2FF] hover:border-[#C7D2FE] transition-colors"
              >
                <IconPlus size={16} />
              </Link>
            )}
            <Link
              href="/help"
              title="How to use"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[#E6E8F0] bg-white px-2.5 text-[12px] font-semibold text-[#4B5563] hover:bg-[#F8F9FC] hover:text-[#1E1B4B] transition-colors"
            >
              <IconHelp size={15} className="text-[#4F46E5]" />
              <span className="hidden xl:inline">How to use</span>
            </Link>
            <div className="hidden sm:flex items-center gap-2.5 pl-2 ml-1 border-l border-[#E6E8F0]">
              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-[#4F46E5] to-[#7C3AED] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="hidden lg:block leading-tight">
                <p className="text-[12px] font-semibold text-[#111827] max-w-[130px] truncate">
                  {user.displayName.replace(/\([^)]*\)/g, "").trim()}
                </p>
                <p className="text-[10.5px] text-[#6B7280]">
                  {ROLE_LABELS[activeMembership.role]}
                  {activeMembership.workplaceName
                    ? ` · ${activeMembership.workplaceName}`
                    : ""}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="lg:hidden shrink-0 whitespace-nowrap rounded-[8px] border border-[#E6E8F0] px-2.5 py-1.5 text-[12px] font-semibold text-[#374151] disabled:opacity-50"
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="lg:hidden border-b border-[#E6E8F0] bg-[#1E1B4B] px-4 py-3 text-white"
          >
            <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2 text-xs">
              <div>
                <p className="font-semibold">{user.displayName}</p>
                <p className="text-[#C7D2FE]">
                  {ROLE_LABELS[activeMembership.role]}
                  {activeMembership.workplaceName
                    ? ` · ${activeMembership.workplaceName}`
                    : ""}
                </p>
              </div>
              <Link
                href="/onboarding"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-[6px] bg-white/10 px-2.5 py-1 text-[11px] font-medium"
              >
                + New business
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {mobileLinks.map(({ href, label, Icon }) => {
                const isInbox = href === "/attendance/review";
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-label={isInbox ? inboxAriaLabel : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-xs font-medium",
                      isActivePath(href)
                        ? "bg-white text-[#1E1B4B] font-semibold"
                        : "text-[#E0E7FF] hover:bg-white/10",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Icon size={14} />
                      {label}
                    </span>
                    {isInbox && badgeText && (
                      <span
                        data-testid="inbox-badge-drawer"
                        aria-hidden="true"
                        className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold leading-none text-white tnum"
                      >
                        {badgeText}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        {switchError && (
          <div className="mx-auto w-full max-w-[1600px] px-4 pt-3 lg:px-6">
            <div className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {switchError}
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 pb-24 lg:px-6 lg:py-6 lg:pb-10 min-w-0">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Quick navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E6E8F0] bg-white/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-4 gap-1 px-2 py-1.5">
          {bottomTabs.map(({ href, label, Icon }) => {
            const active = isActivePath(href);
            const isInbox = href === "/attendance/review";
            return (
              <Link
                key={href}
                href={href}
                aria-label={isInbox ? inboxAriaLabel : undefined}
                data-testid={isInbox ? "nav-inbox-mobile" : undefined}
                className={cn(
                  "flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[9px] text-[11px] font-semibold transition-colors",
                  active
                    ? "bg-[#EEF2FF] text-[#4F46E5]"
                    : "text-[#6B7280] hover:bg-[#F4F5F9]",
                )}
              >
                <span className="relative flex items-center justify-center">
                  <Icon size={17} />
                  {isInbox && badgeText && (
                    <span
                      data-testid="inbox-badge-mobile"
                      aria-hidden="true"
                      className="absolute -right-3 -top-1.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[9.5px] font-bold leading-none text-white ring-2 ring-white tnum"
                    >
                      {badgeText}
                    </span>
                  )}
                </span>
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
