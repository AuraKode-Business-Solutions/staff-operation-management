import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { WideWorkspace, WorkspaceHeader } from "@/components/workspace-layout";
import { hasPermission } from "@/modules/auth/permissions";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";

export const dynamic = "force-dynamic";

interface GuideTask {
  title: string;
  where: string;
  steps: string[];
  outcome: string;
  href?: string;
  linkLabel?: string;
}

export default async function HelpPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/help");
  if (!ctx.activeMembership) redirect("/onboarding");

  const { organizationId, role } = ctx.activeMembership;
  const prisma = getPrisma();
  const capMap = await getCapabilityMap(prisma, organizationId);
  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  const canManageOrg = role === "OWNER" || role === "ADMIN";
  const canReview = hasPermission(role, "attendance:review");
  const canManageKiosk = hasPermission(role, "kiosk:manage") && capMap.kiosk;
  const canRunPayroll = hasPermission(role, "payroll:run:read");
  const canManageField = hasPermission(role, "field:manage") && capMap.field_sales;

  const sections: Array<{
    id: string;
    title: string;
    description: string;
    show: boolean;
    tasks: GuideTask[];
  }> = [
    {
      id: "getting-started",
      title: "Getting started",
      description: "First-time setup steps for business owners and admins.",
      show: canManageOrg,
      tasks: [
        {
          title: "Set up a branch or work location",
          where: "Sidebar → Locations",
          steps: [
            "Open Locations.",
            "Enter the branch name, timezone, and check-in area (50 m works well for most shops and offices).",
            "Choose allowed check-in methods (phone GPS and/or shared kiosk) and save.",
          ],
          outcome: "The branch appears in your list and is ready for staff and schedules.",
          href: "/workplaces",
          linkLabel: "Open Locations",
        },
        {
          title: "Add staff and invite a manager",
          where: "Sidebar → Staff & Invites",
          steps: [
            "Open Staff to create a staff profile (this does not create a login yet).",
            "Open Invites, choose the person's email, role (for example Branch manager), and assigned branch.",
            "Send the invite link so they can create their own password and sign in.",
          ],
          outcome: "The invite shows as Pending until accepted, then changes to Accepted.",
          href: "/invites",
          linkLabel: "Open Invites",
        },
        {
          title: "Choose attendance rules",
          where: "Sidebar → Attendance Rules",
          steps: [
            "Open Attendance Rules and pick the business or branch rule to edit.",
            "Adjust how many minutes late staff can arrive before being marked late, and choose automatic lunch deduction or actual break punches.",
            "Check the summary of what changes and the date it starts, then click Publish.",
          ],
          outcome: "Future dates use the new rule while earlier dates keep their original history.",
          href: "/policies",
          linkLabel: "Open Attendance Rules",
        },
      ],
    },
    {
      id: "managers",
      title: "For managers",
      description: "Daily scheduling, attendance fixes, overtime, and leave approvals.",
      show: canReview,
      tasks: [
        {
          title: "Publish a weekly schedule",
          where: "Sidebar → Rosters",
          steps: [
            "Choose your branch and week.",
            "Assign shifts and weekly days off for each person. Watch for any overlap warnings.",
            "Click Publish so your team can see the schedule on their phones (drafts stay private).",
          ],
          outcome: "The roster status switches from Draft to Published and staff receive a notification.",
          href: "/rosters",
          linkLabel: "Open Rosters",
        },
        {
          title: "Fix a missed punch or approve overtime",
          where: "Sidebar → Reviews",
          steps: [
            "Open Reviews to see waiting requests for your branch.",
            "Read the original punch, employee note, and requested minutes.",
            "Add a brief reason and click Approve or Reject. Working hours update automatically.",
          ],
          outcome: "The original event stays preserved in history and approved overtime shows separately from candidate overtime.",
          href: "/attendance/review",
          linkLabel: "Open Reviews",
        },
        {
          title: "Review a leave request with branch coverage",
          where: "Sidebar → Leave → Approvals",
          steps: [
            "Open Leave and switch to the Approvals tab.",
            "Select a waiting request to inspect remaining balance, exact requested hours (for example 13:00–17:00), and who else is working.",
            "Watch for an amber Short-staffed warning if approving drops below the shift minimum, then choose Approve or Decline.",
          ],
          outcome: "Approved leave immediately updates the employee's balance and appears alongside their schedule.",
          href: "/leave",
          linkLabel: "Open Leave Approvals",
        },
      ],
    },
    {
      id: "employees",
      title: "For employees",
      description: "Quick phone guides for clocking in, breaks, hours, and leave.",
      show: true,
      tasks: [
        {
          title: "Clock in, take a break, and clock out",
          where: "Bottom bar → Today (or Sidebar → Attendance)",
          steps: [
            "Open Attendance and check today's shift and break rule.",
            "Tap Clock in and allow location access when your browser asks.",
            "If your shift uses actual break punches, tap Start break and End break when you step away. If lunch is deducted automatically, no break tap is needed.",
            "At the end of your shift, tap Clock out.",
          ],
          outcome: "You see a green Punch recorded message and your hours worked after breaks update under Your daily working hours.",
          href: "/attendance",
          linkLabel: "Open Attendance",
        },
        {
          title: "Request half a day off and track approval",
          where: "Bottom bar → Leave",
          steps: [
            "Open Leave and check your available balance at the top.",
            "Pick the leave type, choose Morning off (first half — 0.5 day) or Afternoon off (second half — 0.5 day), pick the date, and enter a short reason.",
            "Check the preview showing how much leave will be used (holidays and weekly offs are skipped automatically), then tap Submit leave request.",
          ],
          outcome: "The request shows Awaiting approval under My requests until your manager decides.",
          href: "/leave#request-leave",
          linkLabel: "Request leave",
        },
        {
          title: "Check your monthly pay and finalized statements",
          where: "Sidebar / Bottom bar → My Pay (or Me → My Pay)",
          steps: [
            "Open My Pay to see the current month and switch to earlier months using the period selector.",
            "Estimated take-home pay is shown for open months — approved attendance fixes, overtime, or leave can change it before close. Items waiting for approval appear separately.",
            "Final take-home pay is shown for closed months and matches your locked statement. Tap Open finalized statement → to view the full breakdown.",
            "Paid shows bank or cash payments already recorded. Still owed is take-home pay minus payments recorded.",
          ],
          outcome: "You can clearly tell the difference between Estimated, Final, Already paid, and Still owed for every month.",
          href: "/my-pay",
          linkLabel: "Open My Pay",
        },
      ],
    },
    {
      id: "payroll",
      title: "Payroll closing, Excel exports & reconciliation",
      description: "Lock periods safely, download reconciliation workbooks, record external payments, and handle late corrections.",
      show: canRunPayroll && capMap.payroll,
      tasks: [
        {
          title: "Review discrepancies and close a payroll period",
          where: "Sidebar → Payroll → Payroll runs",
          steps: [
            "Set the start date, end date, and branch scope, then click Generate draft.",
            "Click Review payroll to check unresolved attendance, missing rates, and unapproved overtime.",
            "Use the Open → link beside each blocker to fix it, then click Review payroll again.",
            "Once zero blockers remain, click Approve payroll and then Close payroll to lock the snapshot and generate employee statements.",
          ],
          outcome: "The run locks with a revision number (for example Rev 1). Future edits to attendance or rates will never change these closed totals.",
          href: "/payroll?tab=runs",
          linkLabel: "Open Payroll runs",
        },
        {
          title: "Download Excel, record payments, and handle late corrections",
          where: "Sidebar → Payroll → Payroll runs (closed run)",
          steps: [
            "Click Download Excel (Rev N) for the 3-sheet workbook (Summary, Employee Breakdown with SUM formulas, and Line Trace).",
            "Under Record payment, enter the bank transfer amount, date, and reference (like UTR-2027-02) to update the remaining balance.",
            "For a mistake discovered after close, either add an adjustment to an open future period under Late correction or enter a reason and click Reopen run to issue a new revision while preserving old statements and payments.",
          ],
          outcome: "Workbook totals, employee statements, and payment reconciliation always match the finalized revision.",
          href: "/payroll?tab=runs",
          linkLabel: "Open Payroll reconciliation",
        },
      ],
    },
    {
      id: "field",
      title: "Field assignments & geotagged visits",
      description: "Organize customer sites, assign visits, check in online or offline, and review exceptions.",
      show: capMap.field_sales,
      tasks: [
        {
          title: "Assign customer visits and review field check-ins",
          where: "Sidebar → Field",
          steps: [
            "Open Sites & territories to add customer sites (kept distinct from shift clock-in branches).",
            "Switch to Assign visit, pick a customer site, field rep, date, time window, and optional repeat rule, then click Assign visit.",
            "On Visits board, click any visit to inspect GPS distance, accuracy, photo evidence, sign-off, and review Needs review events using Approve or Reject.",
            "Use Reassign or Cancel with a reason if plans change; any offline action captured before the change will be flagged for review instead of overwriting the wrong visit.",
          ],
          outcome: "Authorized managers see live Assigned, In progress, Completed, and Needs review status with a full audit log.",
          href: canManageField ? "/field" : undefined,
          linkLabel: canManageField ? "Open Field" : undefined,
        },
        {
          title: "Check in, check out, and sync offline visits",
          where: "Bottom bar / Menu → My Visits",
          steps: [
            "Open My Visits to view today's customer sites, windows, and instructions.",
            "Tap Check in, choose Use GPS or Site QR (plus optional photo or customer sign-off), and tap Confirm check in.",
            "If you have no signal, toggle Queue offline (or submit while offline) so the action shows Saved on this device.",
            "When back online, tap Sync now — accepted events move to Synced, and conflicts or uncertain GPS readings move to Needs review.",
          ],
          outcome: "Your visit updates cleanly with original capture time and server receipt time preserved. Visits stay separate from shift attendance unless enabled on the site.",
          href: "/visits",
          linkLabel: "Open My Visits",
        },
      ],
    },
    {
      id: "kiosk",
      title: "Shared branch kiosk",
      description: "Pairing a shared tablet, PIN/badge check-ins, and offline messages.",
      show: canManageKiosk || capMap.kiosk,
      tasks: [
        {
          title: "Pair a branch kiosk and set staff PINs",
          where: "Sidebar → Kiosk",
          steps: [
            "Managers open Kiosk → Kiosk devices to register a device and get a one-time pairing code.",
            "Open /kiosk on the shared tablet and enter the pairing code.",
            "Under PINs & badges, assign a 4–6 digit PIN or badge code to each team member.",
          ],
          outcome: "The kiosk shows your branch name and Online status, ready for rapid staff check-ins.",
          href: canManageKiosk ? "/kiosk/admin" : "/kiosk",
          linkLabel: canManageKiosk ? "Open Kiosk Setup" : "Open Kiosk",
        },
        {
          title: "Understand kiosk offline messages",
          where: "Shared kiosk screen (/kiosk)",
          steps: [
            "If the internet drops, keep punching — the kiosk shows Saved on this device and keeps the punch safely in the browser.",
            "When the connection returns, punches sync automatically (or tap Sync now).",
            "After each person, the screen clears automatically so the next person cannot see their name.",
          ],
          outcome: "Synced means confirmed by the server. Needs review means a manager should check a conflict or revoked device.",
          href: "/kiosk",
          linkLabel: "Open Kiosk",
        },
      ],
    },
    {
      id: "troubleshooting",
      title: "Common problems",
      description: "Plain-language fixes for the issues people hit most often.",
      show: true,
      tasks: [
        {
          title: "Location permission denied",
          where: "Browser address bar / phone settings",
          steps: [
            "Tap the lock/site-settings icon beside the web address.",
            "Allow Location for this site, then return and tap Clock in again.",
            "If you still can't share location, tap Request review on Attendance so your manager can verify the time.",
          ],
          outcome: "Your punch records normally once location is allowed, or goes straight to your manager for review.",
          href: "/attendance",
          linkLabel: "Go to Attendance",
        },
        {
          title: "Outside the work area (punch rejected)",
          where: "Attendance screen",
          steps: [
            "Move closer to your branch entrance and tap Clock in again.",
            "If you are already on site and GPS drifted, tap Request location review and briefly explain where you were standing.",
          ],
          outcome: "A green Punch recorded message appears when inside the area, or a waiting review request is sent to your manager.",
          href: "/attendance",
          linkLabel: "Go to Attendance",
        },
        {
          title: "No shift visible today",
          where: "Schedule screen",
          steps: [
            "Check My Schedule for the current week.",
            "Draft schedules stay private until your manager clicks Publish. Ask your manager to publish this week's roster.",
          ],
          outcome: "Once published, your shift appears under Next 7 days and on Attendance.",
          href: "/schedule",
          linkLabel: "Open My Schedule",
        },
        {
          title: "Invite expired",
          where: "Sidebar → Invites (admins/owners)",
          steps: [
            "Ask your owner or admin to open Invites and send a fresh invitation to the same email address.",
            "Open the new link and create your password.",
          ],
          outcome: "The new invite lets you sign in and links you to your branch immediately.",
          href: canManageOrg ? "/invites" : undefined,
          linkLabel: canManageOrg ? "Open Invites" : undefined,
        },
      ],
    },
  ].filter((s) => s.show);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <WideWorkspace>
        <WorkspaceHeader
          title="How to use Staff Operations"
          subtitle="Step-by-step guides tailored to your role and the features your business uses. Each guide shows where to go, what to click, and how to know it worked."
        />

        {/* Quick jump tabs */}
        <nav aria-label="Help topics" className="flex flex-wrap gap-2">
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className="rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--color-teal-ink)] transition-colors"
            >
              {s.title}
            </a>
          ))}
        </nav>

        <div className="space-y-8">
          {sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="scroll-mt-24 space-y-3.5"
            >
              <div className="border-b border-[var(--border)] pb-2">
                <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  {section.title}
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  {section.description}
                </p>
              </div>

              <div className={section.tasks.length === 3 ? "grid gap-4 md:grid-cols-2 lg:grid-cols-3" : "grid gap-4 lg:grid-cols-2"}>
                {section.tasks.map((task) => (
                  <article
                    key={task.title}
                    className="flex h-full flex-col justify-between rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-5"
                  >
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                        {task.where}
                      </p>
                      <h3 className="mt-1 text-[15px] font-semibold text-[var(--text-primary)]">
                        {task.title}
                      </h3>
                      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                        {task.steps.map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                      <p className="mt-3.5 rounded-[var(--radius-control)] border border-[var(--color-ok-border)] bg-[var(--ok-bg)]/70 px-3 py-2 text-xs text-[var(--ok-text)]">
                        <strong>How you know it worked:</strong> {task.outcome}
                      </p>
                    </div>
                    {task.href && task.linkLabel && (
                      <div className="mt-4">
                        <Link
                          href={task.href}
                          className="inline-flex min-h-[36px] items-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-low)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--color-teal-ink)] transition-colors"
                        >
                          {task.linkLabel} →
                        </Link>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      </WideWorkspace>
    </AppShell>
  );
}
