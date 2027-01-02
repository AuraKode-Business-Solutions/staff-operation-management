import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { KekaDashboardClient } from "@/components/keka-dashboard-client";
import {
  ActionLink,
  StatusTag,
} from "@/components/editorial-ui";
import {
  IconArrowRight,
  IconCalendar,
  IconClock,
  IconMapPin,
  IconSun,
  IconUsers,
} from "@/components/icons";
import { WideWorkspace, WorkspaceHeader } from "@/components/workspace-layout";
import { loadOwnerOverview } from "@/modules/dashboard/load-owner-overview";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function RoleHomePage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/home");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { organizationId, role, workplaceId, organizationName, workplaceName } =
    ctx.activeMembership;
  const isEmployeeOnly = role === "EMPLOYEE" || role === "FIELD_REP";

  const data = await loadOwnerOverview(getPrisma(), {
    organizationId,
    organizationName,
    role,
    workplaceId,
    workplaceName,
  });

  const firstName =
    ctx.displayName.replace(/\([^)]*\)/g, "").trim().split(" ")[0] ??
    ctx.displayName;

  if (isEmployeeOnly) {
    const myShift = data.staffRows[0] ?? null;
    return (
      <AppShell
        user={{ displayName: ctx.displayName, email: ctx.email }}
        activeMembership={ctx.activeMembership}
        memberships={ctx.memberships}
        enabledCapabilities={data.enabledCapabilities}
      >
        <WideWorkspace>
          <WorkspaceHeader
            eyebrow={`${workplaceName ?? organizationName} · ${data.dateShort}`}
            title={`Hi, ${firstName}`}
            subtitle="Clock in, check your schedule, review your hours, or request time off."
            helpHref="/help#employees"
            helpLabel="Guide"
            actions={
              <div className="flex flex-wrap gap-2">
                <ActionLink href="/leave#request-leave" variant="secondary">
                  <IconSun size={15} />
                  Request leave
                </ActionLink>
                <ActionLink href="/attendance" variant="primary">
                  <IconClock size={15} />
                  Open attendance
                </ActionLink>
              </div>
            }
          />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            {/* Left focal shift card */}
            <section className="lg:col-span-5 keka-focal rounded-[14px] p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-indigo-200">
                    Today&apos;s shift
                  </p>
                  <p className="mt-1.5 text-[24px] font-bold tracking-[-0.02em] text-white">
                    {myShift?.shiftName ?? "Check attendance"}
                  </p>
                  {myShift?.startTimeLocal && myShift?.endTimeLocal && (
                    <p className="mt-1 font-mono text-[14px] text-indigo-100 tnum">
                      {myShift.startTimeLocal}–{myShift.endTimeLocal}
                      {myShift.crossesMidnight ? " +1d" : ""}
                    </p>
                  )}
                </div>
                <StatusTag
                  tone={
                    myShift?.state === "WORKING"
                      ? "ok"
                      : myShift?.state === "ON_LEAVE"
                        ? "warn"
                        : "info"
                  }
                  dot
                >
                  {myShift?.state === "WORKING"
                    ? "Clocked in"
                    : myShift?.state === "COMPLETE"
                      ? "Shift done"
                      : myShift?.state === "ON_LEAVE"
                        ? "On leave"
                        : "Ready"}
                </StatusTag>
              </div>

              <div className="flex items-center gap-2 rounded-[10px] border border-white/15 bg-white/10 px-3.5 py-2.5 text-xs text-indigo-100">
                <IconMapPin size={14} className="shrink-0 text-indigo-200" />
                <span>{workplaceName ?? organizationName}</span>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <Link
                  href="/attendance"
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-[9px] bg-white px-4 py-2 text-sm font-semibold text-[#1E1B4B] hover:bg-indigo-50 transition-colors whitespace-nowrap"
                >
                  <IconClock size={15} />
                  {myShift?.state === "WORKING" ? "Manage shift" : "Clock in / out"}
                </Link>
                <Link
                  href="/schedule"
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[9px] border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap"
                >
                  View week
                </Link>
              </div>
            </section>

            {/* Right 2x2 quick action workspace */}
            <section className="lg:col-span-7 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                {
                  href: "/attendance",
                  Icon: IconClock,
                  title: "Attendance & breaks",
                  desc: "Clock in, take a break, and review your daily hours after breaks.",
                  cta: "Open attendance",
                },
                {
                  href: "/schedule",
                  Icon: IconCalendar,
                  title: "My schedule",
                  desc: "View published shifts, weekly days off, holidays, and request swaps.",
                  cta: "View schedule",
                },
                {
                  href: "/leave#request-leave",
                  Icon: IconSun,
                  title: "Leave & time off",
                  desc: "Check available balances and request full or half days off.",
                  cta: "Request leave",
                },
                {
                  href: "/portal",
                  Icon: IconUsers,
                  title: "My portal",
                  desc: "All-in-one overview of shifts, leave balances, holidays, and history.",
                  cta: "Open portal",
                },
              ].map(({ href, Icon, title, desc, cta }) => (
                <Link
                  key={href}
                  href={href}
                  className="keka-card keka-card-interactive flex flex-col justify-between gap-4 p-5"
                >
                  <div>
                    <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#EEF2FF] text-[#4F46E5]">
                      <Icon size={18} />
                    </span>
                    <h2 className="mt-3 text-[15px] font-semibold text-[#111827]">
                      {title}
                    </h2>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#6B7280]">
                      {desc}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5]">
                    {cta}
                    <IconArrowRight size={13} />
                  </span>
                </Link>
              ))}
            </section>
          </div>

          <section className="keka-card flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#111827]">
                Need help with clocking in, location checks, or half-day leave?
              </p>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Read short step-by-step guides tailored to your role.
              </p>
            </div>
            <ActionLink href="/help#employees" variant="secondary">
              Open How to use →
            </ActionLink>
          </section>
        </WideWorkspace>
      </AppShell>
    );
  }

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={data.enabledCapabilities}
    >
      <KekaDashboardClient data={data} ownerFirstName={firstName} />
    </AppShell>
  );
}
