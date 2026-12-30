import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { KekaDashboardClient } from "@/components/keka-dashboard-client";
import {
  ActionLink,
  EditorialPanel,
  StatusTag,
} from "@/components/editorial-ui";
import {
  IconArrowRight,
  IconCalendar,
  IconClock,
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
        <WideWorkspace className="max-w-3xl">
          <WorkspaceHeader
            eyebrow={`${workplaceName ?? organizationName} · ${data.dateShort}`}
            title={`Hi, ${firstName}`}
            subtitle="Clock in, check your schedule, or request time off."
            helpHref="/help#employees"
            helpLabel="Guide"
            actions={
              <ActionLink href="/attendance" variant="primary">
                <IconClock size={15} />
                Open attendance
              </ActionLink>
            }
          />
          <EditorialPanel className="keka-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ECEEF5] bg-[#F8F9FC] px-5 py-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B7280]">
                  Today&apos;s shift
                </p>
                <p className="mt-0.5 text-lg font-bold text-[#111827]">
                  {myShift?.shiftName ?? "Check attendance"}
                </p>
              </div>
              <StatusTag
                tone={myShift?.state === "WORKING" ? "ok" : "info"}
                dot
              >
                {myShift?.state === "WORKING" ? "Clocked in" : "Ready"}
              </StatusTag>
            </div>
            <div className="divide-y divide-[#F1F3F8]">
              {[
                {
                  href: "/attendance",
                  Icon: IconClock,
                  title: "Attendance & breaks",
                  desc: "Clock in, take a break, and review your daily hours.",
                },
                {
                  href: "/schedule",
                  Icon: IconCalendar,
                  title: "My schedule",
                  desc: "Published shifts, weekly days off, holidays, and swaps.",
                },
                {
                  href: "/leave#request-leave",
                  Icon: IconSun,
                  title: "Leave & time off",
                  desc: "Check balances and request full or half days.",
                },
                {
                  href: "/portal",
                  Icon: IconUsers,
                  title: "My portal",
                  desc: "All-in-one view of shifts, holidays, balances, and history.",
                },
              ].map(({ href, Icon, title, desc }) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-[#F8F9FC] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#E7F3EF] text-[#0D5C4B]">
                      <Icon size={16} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827]">
                        {title}
                      </p>
                      <p className="text-xs text-[#6B7280] truncate">{desc}</p>
                    </div>
                  </div>
                  <IconArrowRight size={15} className="shrink-0 text-[#9CA3AF]" />
                </Link>
              ))}
            </div>
          </EditorialPanel>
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
