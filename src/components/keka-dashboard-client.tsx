"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type {
  OverviewApproval,
  OverviewStaffRow,
  OwnerOverviewData,
} from "@/modules/dashboard/load-owner-overview";
import { cn } from "@/lib/utils";
import {
  IconArrowRight,
  IconCalendar,
  IconClock,
  IconInbox,
  IconMapPin,
  IconSliders,
  IconSun,
  IconTablet,
  IconUsers,
  IconX,
} from "@/components/icons";

const AVATAR_PALETTES = [
  "bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]",
  "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
  "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]",
  "bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]",
  "bg-[#FDF2F8] text-[#BE185D] border-[#FBCFE8]",
  "bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]",
];

function avatarTone(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_PALETTES[sum % AVATAR_PALETTES.length]!;
}

function initials(name: string): string {
  const parts = name.replace(/\([^)]*\)/g, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SO";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

const STATE_BADGE: Record<
  OverviewStaffRow["state"],
  { label: string; dot: string; pill: string }
> = {
  WORKING: {
    label: "Working",
    dot: "bg-[#10B981]",
    pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
  },
  ON_BREAK: {
    label: "On break",
    dot: "bg-[#F59E0B]",
    pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
  },
  SCHEDULED: {
    label: "Scheduled",
    dot: "bg-[#0EA5E9]",
    pill: "bg-[#F0F9FF] text-[#075985] border-[#BAE6FD]",
  },
  ON_LEAVE: {
    label: "On leave",
    dot: "bg-[#F97316]",
    pill: "bg-[#FFF7ED] text-[#9A3412] border-[#FED7AA]",
  },
  COMPLETE: {
    label: "Complete",
    dot: "bg-[#6B7280]",
    pill: "bg-[#F3F4F6] text-[#374151] border-[#E5E7EB]",
  },
  OFF: {
    label: "Day off",
    dot: "bg-[#9CA3AF]",
    pill: "bg-[#F9FAFB] text-[#6B7280] border-[#E5E7EB]",
  },
};

function AttendanceDonut({
  segments,
  total,
}: {
  segments: Array<{ label: string; count: number; color: string }>;
  total: number;
}) {
  const radius = 50;
  const stroke = 14;
  const circumference = 2 * Math.PI * radius;
  const sum = Math.max(
    segments.reduce((acc, s) => acc + s.count, 0),
    1,
  );
  let offset = 0;

  return (
    <div className="relative h-[136px] w-[136px] shrink-0">
      <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90">
        <circle
          cx="66"
          cy="66"
          r={radius}
          fill="none"
          stroke="#EEF0F6"
          strokeWidth={stroke}
        />
        {segments
          .filter((s) => s.count > 0)
          .map((seg) => {
            const len = (seg.count / sum) * circumference;
            const currentOffset = offset;
            offset += len;
            return (
              <circle
                key={seg.label}
                cx="66"
                cy="66"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={stroke}
                strokeDasharray={`${Math.max(len - 2, 1)} ${circumference}`}
                strokeDashoffset={-currentOffset}
                strokeLinecap="round"
              />
            );
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
        <span className="text-[26px] font-bold tracking-[-0.03em] text-[#111827] tnum">
          {total}
        </span>
        <span className="text-[11px] font-medium text-[#6B7280]">today</span>
      </div>
    </div>
  );
}

export function KekaDashboardClient({
  data,
  ownerFirstName,
}: {
  data: OwnerOverviewData;
  ownerFirstName: string;
}) {
  const router = useRouter();
  const [branchFilter, setBranchFilter] = useState<string>("ALL");
  const [rosterTab, setRosterTab] = useState<
    "ALL" | "WORKING" | "SCHEDULED" | "ON_LEAVE" | "COMPLETE"
  >("ALL");
  const [activeApproval, setActiveApproval] = useState<OverviewApproval | null>(
    null,
  );
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string } | null>(null);

  useEffect(() => {
    if (!activeApproval) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveApproval(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeApproval]);

  const filteredBranches = useMemo(
    () =>
      data.branches.filter(
        (b) => branchFilter === "ALL" || b.id === branchFilter,
      ),
    [data.branches, branchFilter],
  );

  const filteredStaff = useMemo(
    () =>
      data.staffRows.filter(
        (r) => branchFilter === "ALL" || r.workplaceId === branchFilter,
      ),
    [data.staffRows, branchFilter],
  );

  const displayedStaff = useMemo(() => {
    if (rosterTab === "ALL") return filteredStaff;
    if (rosterTab === "WORKING") {
      return filteredStaff.filter(
        (r) => r.state === "WORKING" || r.state === "ON_BREAK",
      );
    }
    return filteredStaff.filter((r) => r.state === rosterTab);
  }, [filteredStaff, rosterTab]);

  const scopedApprovals = useMemo(
    () =>
      data.approvals.filter(
        (a) => branchFilter === "ALL" || a.workplaceId === branchFilter,
      ),
    [data.approvals, branchFilter],
  );

  const pendingApprovals = scopedApprovals.filter((a) => a.isPending);
  const shownApprovals =
    pendingApprovals.length > 0 ? pendingApprovals : scopedApprovals.slice(0, 4);

  const counts = useMemo(
    () => ({
      scheduled: filteredStaff.filter((r) => r.state !== "OFF").length,
      working: filteredStaff.filter(
        (r) => r.state === "WORKING" || r.state === "ON_BREAK",
      ).length,
      expected: filteredStaff.filter((r) => r.state === "SCHEDULED").length,
      onLeave: filteredStaff.filter(
        (r) => r.state === "ON_LEAVE" || r.leaveOverlap?.status === "APPROVED",
      ).length,
      complete: filteredStaff.filter((r) => r.state === "COMPLETE").length,
    }),
    [filteredStaff],
  );

  const donutSegments = [
    { label: "Working", count: counts.working, color: "#10B981" },
    { label: "Scheduled", count: counts.expected, color: "#0EA5E9" },
    { label: "On leave", count: counts.onLeave, color: "#F97316" },
    { label: "Complete", count: counts.complete, color: "#4F46E5" },
  ];

  const hourNum = Math.floor(data.currentTimeMinutes / 60);
  const greeting =
    hourNum < 12 ? "Good morning" : hourNum < 17 ? "Good afternoon" : "Good evening";

  async function submitDecision(ap: OverviewApproval, action: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const url =
        ap.kind === "leave"
          ? `/api/v1/leave/${ap.recordId}/review`
          : `/api/v1/attendance/requests/${ap.recordId}/review`;
      const body =
        ap.kind === "leave"
          ? { action, decisionNote: decisionNote.trim() || undefined }
          : {
              decision: action === "APPROVE" ? "APPROVE" : "REJECT",
              decisionNote: decisionNote.trim() || "Reviewed from dashboard",
            };
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setFeedback({ tone: "err", msg: json.error?.message ?? "Could not save decision." });
        return;
      }
      setFeedback({
        tone: "ok",
        msg:
          action === "APPROVE"
            ? "Approved successfully."
            : action === "APPROVE_CANCEL"
              ? "Leave cancelled and balance restored once."
              : "Declined.",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      {/* Compact Executive Greeting + Branch Switcher + Live Clock */}
      <header className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-bold tracking-[-0.025em] text-[#111827] lg:text-[24px]">
              {greeting}, {ownerFirstName}
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E0E4F0] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#4B5563] tnum">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
              {data.dateShort} · {data.currentTimeLabel}
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-[#6B7280]">
            Here&apos;s what&apos;s happening across{" "}
            <strong className="font-medium text-[#374151]">
              {data.organizationName}
            </strong>{" "}
            today.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!data.isManager && data.branches.length > 1 && (
            <div
              role="group"
              aria-label="Filter by branch"
              className="inline-flex items-center rounded-[9px] border border-[#E0E4F0] bg-white p-0.5 text-[12px]"
            >
              <button
                type="button"
                aria-pressed={branchFilter === "ALL"}
                onClick={() => setBranchFilter("ALL")}
                className={cn(
                  "rounded-[7px] px-2.5 py-1.5 font-semibold transition-all",
                  branchFilter === "ALL"
                    ? "bg-[#4F46E5] text-white shadow-sm"
                    : "text-[#4B5563] hover:text-[#111827]",
                )}
              >
                All ({data.branches.length})
              </button>
              {data.branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={branchFilter === b.id}
                  onClick={() => setBranchFilter(b.id)}
                  className={cn(
                    "rounded-[7px] px-2.5 py-1.5 font-semibold transition-all whitespace-nowrap",
                    branchFilter === b.id
                      ? "bg-[#4F46E5] text-white shadow-sm"
                      : "text-[#4B5563] hover:text-[#111827]",
                  )}
                >
                  {b.name}
                </button>
              ))}
            </div>
          )}

          <Link
            href="/rosters"
            className="inline-flex h-[36px] items-center gap-1.5 rounded-[9px] border border-[#D1D5E2] bg-white px-3.5 text-[12px] font-semibold text-[#111827] hover:bg-[#F8F9FC] transition-colors whitespace-nowrap"
          >
            <IconCalendar size={14} className="text-[#4F46E5]" />
            Publish roster
          </Link>
          {!data.isManager && (
            <Link
              href="/employees"
              className="inline-flex h-[36px] items-center gap-1.5 rounded-[9px] bg-[#4F46E5] px-3.5 text-[12px] font-semibold text-white hover:bg-[#4338CA] shadow-[0_2px_8px_rgba(79,70,229,0.28)] transition-colors whitespace-nowrap"
            >
              <IconUsers size={14} />
              Add staff
            </Link>
          )}
        </div>
      </header>

      {/* Unified Keka Quick-Stats Bar (one sleek surface with hairline dividers) */}
      <section
        aria-label="Today at a glance"
        className="keka-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#ECEEF5] overflow-hidden"
      >
        {[
          {
            label: "Active Team",
            value: data.totalActiveStaff,
            sub: `${data.branches.length} location${data.branches.length === 1 ? "" : "s"}`,
            iconBg: "bg-[#EEF2FF] text-[#4F46E5]",
            Icon: IconUsers,
          },
          {
            label: "On Duty / Scheduled",
            value: `${counts.working} / ${counts.scheduled}`,
            sub: `${counts.complete} shift${counts.complete === 1 ? "" : "s"} completed`,
            iconBg: "bg-[#ECFDF5] text-[#059669]",
            Icon: IconClock,
          },
          {
            label: "On Leave Today",
            value: counts.onLeave,
            sub: `${data.upcomingLeaves.length} upcoming approved`,
            iconBg: "bg-[#FFF7ED] text-[#EA580C]",
            Icon: IconSun,
          },
          {
            label: "Pending Approvals",
            value: pendingApprovals.length,
            sub:
              pendingApprovals.length > 0
                ? "Needs your decision"
                : `${scopedApprovals.length} recent decisions`,
            iconBg:
              pendingApprovals.length > 0
                ? "bg-[#FEF2F2] text-[#DC2626]"
                : "bg-[#F0F9FF] text-[#0284C7]",
            Icon: IconInbox,
          },
        ].map(({ label, value, sub, iconBg, Icon }, idx) => (
          <div
            key={label}
            className={cn(
              "flex items-center gap-2.5 sm:gap-3.5 px-3.5 py-3.5 sm:px-5 sm:py-4",
              idx % 2 === 1 ? "border-l border-[#ECEEF5] lg:border-l-0" : "",
            )}
          >
            <span
              className={cn(
                "flex h-9 w-9 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-[11px]",
                iconBg,
              )}
            >
              <Icon size={20} />
            </span>
            <div className="min-w-0 leading-tight">
              <p className="text-[11.5px] font-medium text-[#6B7280]">{label}</p>
              <p className="mt-1 text-[20px] sm:text-[22px] font-bold tracking-[-0.025em] text-[#111827] tnum">
                {value}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6B7280] leading-snug">{sub}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Main Asymmetric Keka 2.0 Grid (8 cols Left / 4 cols Right) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-start">
        {/* LEFT COLUMN (8 cols) */}
        <div className="xl:col-span-8 space-y-5 min-w-0">
          {/* Today's Workforce Pulse: SVG Radial Donut + Branch Breakdown Bars */}
          <section className="keka-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#ECEEF5]">
              <div>
                <h2 className="text-[15px] font-semibold text-[#111827]">
                  Today&apos;s attendance &amp; branch pulse
                </h2>
                <p className="text-[12px] text-[#6B7280]">
                  Live shift status across{" "}
                  {branchFilter === "ALL"
                    ? "all branches"
                    : filteredBranches[0]?.name ?? "branch"}
                </p>
              </div>
              <Link
                href="/attendance/review"
                className="text-[12px] font-semibold text-[#4F46E5] hover:underline"
              >
                Open attendance log →
              </Link>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-[auto_1fr] items-center">
              {/* Donut + Legend */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-5">
                <AttendanceDonut
                  segments={donutSegments}
                  total={counts.scheduled}
                />
                <ul className="space-y-2 text-[12.5px] min-w-[130px] tnum">
                  {donutSegments.map((s) => (
                    <li
                      key={s.label}
                      className="flex items-center justify-between gap-4"
                    >
                      <span className="inline-flex items-center gap-2 text-[#4B5563]">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: s.color }}
                        />
                        {s.label}
                      </span>
                      <span className="font-semibold text-[#111827]">{s.count}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Branch coverage progress bars */}
              <div className="space-y-3.5 md:border-l md:border-[#ECEEF5] md:pl-6">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B7280]">
                  By branch
                </p>
                {filteredBranches.map((b) => {
                  const engaged = b.workingCount + b.onBreakCount;
                  const pct =
                    b.scheduledCount > 0
                      ? Math.min(100, Math.round((engaged / b.scheduledCount) * 100))
                      : 0;
                  return (
                    <div key={b.id} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-[13px]">
                        <span className="font-semibold text-[#111827] inline-flex items-center gap-1.5 truncate">
                          <IconMapPin size={13} className="text-[#4F46E5] shrink-0" />
                          {b.name}
                          <span className="font-mono text-[10.5px] font-normal text-[#6B7280]">
                            ({b.geofenceRadiusMeters} m)
                          </span>
                        </span>
                        <span className="text-[12px] text-[#4B5563] shrink-0 tnum">
                          <strong className="text-[#111827]">{engaged}</strong>/
                          {b.scheduledCount} live
                          {b.onLeaveCount > 0 ? ` · ${b.onLeaveCount} leave` : ""}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF0F6]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#4F46E5] to-[#10B981] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Keka-Style Tabbed Who's In & Shift Feed */}
          <section className="keka-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF5] px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Who&apos;s in today
              </h2>

              <div
                role="tablist"
                aria-label="Filter team status"
                className="flex flex-nowrap overflow-x-auto max-w-full items-center gap-1 rounded-[8px] bg-[#F4F5F9] p-0.5 text-[11.5px]"
              >
                {(
                  [
                    { id: "ALL", label: `All (${filteredStaff.length})` },
                    { id: "WORKING", label: `Working (${counts.working})` },
                    { id: "SCHEDULED", label: `Scheduled (${counts.expected})` },
                    { id: "ON_LEAVE", label: `Leave (${counts.onLeave})` },
                    { id: "COMPLETE", label: `Done (${counts.complete})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={rosterTab === t.id}
                    onClick={() => setRosterTab(t.id)}
                    className={cn(
                      "rounded-[6px] px-2.5 py-1 font-semibold transition-all whitespace-nowrap",
                      rosterTab === t.id
                        ? "bg-white text-[#4F46E5] shadow-sm"
                        : "text-[#6B7280] hover:text-[#111827]",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {displayedStaff.length === 0 ? (
              <div className="px-5 py-10 text-center text-[13px] text-[#6B7280]">
                No team members match this filter right now.
              </div>
            ) : (
              <ul className="divide-y divide-[#F1F3F8]">
                {displayedStaff.map((row) => {
                  const badge = STATE_BADGE[row.state];
                  const linkedAp = row.linkedApprovalId
                    ? data.approvals.find((a) => a.id === row.linkedApprovalId)
                    : null;
                  return (
                    <li
                      key={row.id}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[#F8F9FC] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-[11.5px] font-bold",
                            avatarTone(row.employeeName),
                          )}
                        >
                          {initials(row.employeeName)}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-semibold text-[#111827] truncate">
                            {row.employeeName}
                            <span className="ml-2 font-mono text-[10.5px] font-normal text-[#9CA3AF]">
                              {row.employeeCode}
                            </span>
                          </p>
                          <p className="text-[12px] text-[#6B7280] truncate">
                            {row.workplaceName} · {row.shiftName}
                            {row.leaveOverlap ? (
                              <span className="ml-1.5 font-medium text-[#C2410C]">
                                · {row.leaveOverlap.label}
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 ml-12 sm:ml-0">
                        <div className="text-right tnum">
                          <p className="text-[12.5px] font-semibold text-[#111827]">
                            {row.startTimeLocal && row.endTimeLocal
                              ? `${row.startTimeLocal}–${row.endTimeLocal}${row.crossesMidnight ? " +1d" : ""}`
                              : "Flexible"}
                          </p>
                          {row.clockInLabel && (
                            <p className="text-[10.5px] text-[#6B7280]">
                              In {row.clockInLabel}
                            </p>
                          )}
                        </div>
                        <span
                          className={cn(
                            "inline-flex min-w-[84px] items-center justify-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            badge.pill,
                          )}
                        >
                          <span className={cn("h-1.5 w-1.5 rounded-full", badge.dot)} />
                          {badge.label}
                        </span>
                        <span className="hidden md:inline-flex w-[48px] justify-end">
                          {linkedAp && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveApproval(linkedAp);
                                setDecisionNote("");
                                setFeedback(null);
                              }}
                              className="inline-flex h-7 items-center rounded-[6px] border border-[#E0E4F0] bg-white px-2 text-[11px] font-semibold text-[#4F46E5] hover:bg-[#EEF2FF]"
                            >
                              View
                            </button>
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (4 cols): Action Inbox + Holidays & Leave + Quick Actions */}
        <div className="xl:col-span-4 space-y-5 min-w-0">
          {/* Action Inbox (Approvals) */}
          <section className="keka-card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#ECEEF5] px-5 py-3.5 bg-gradient-to-r from-[#F8F9FC] to-white">
              <div>
                <h2 className="text-[15px] font-semibold text-[#111827]">
                  {pendingApprovals.length > 0 ? "Action inbox" : "Recent requests"}
                </h2>
                <p className="text-[11.5px] text-[#6B7280]">
                  {pendingApprovals.length > 0
                    ? `${pendingApprovals.length} awaiting your review`
                    : "All caught up — inspect recent decisions"}
                </p>
              </div>
              <Link
                href="/leave"
                className="text-[12px] font-semibold text-[#4F46E5] hover:underline"
              >
                All →
              </Link>
            </div>

            {shownApprovals.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-[#6B7280]">
                No requests found for this branch.
              </div>
            ) : (
              <ul className="divide-y divide-[#F1F3F8]">
                {shownApprovals.map((ap) => (
                  <li key={ap.id} className="p-4 hover:bg-[#F8F9FC] transition-colors">
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold",
                          avatarTone(ap.employeeName),
                        )}
                      >
                        {initials(ap.employeeName)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-[#111827] leading-snug">
                          {ap.title}
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-[#6B7280] tnum">
                          {ap.workplaceName} · {ap.dateLabel}
                        </p>
                        <p
                          className={cn(
                            "mt-1.5 inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11px] font-semibold tnum",
                            ap.isShortStaffed
                              ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                              : "border-[#E6E8F0] bg-[#F8F9FC] text-[#4B5563]",
                          )}
                        >
                          {ap.impactLine}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid={`keka-approval-${ap.recordId}`}
                        onClick={() => {
                          setActiveApproval(ap);
                          setDecisionNote("");
                          setFeedback(null);
                        }}
                        className="shrink-0 rounded-[7px] border border-[#C7D2FE] bg-[#EEF2FF] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#4338CA] hover:bg-[#4F46E5] hover:text-white hover:border-[#4F46E5] transition-colors"
                      >
                        Review
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Keka Signature Holidays & Upcoming Time Off */}
          <section className="keka-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#ECEEF5] px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Holidays &amp; time off
              </h2>
              <Link
                href="/rosters"
                className="text-[12px] font-semibold text-[#4F46E5] hover:underline"
              >
                Calendar →
              </Link>
            </div>

            <div className="p-4 space-y-4">
              {data.upcomingHolidays.length > 0 && (
                <div className="space-y-2">
                  {data.upcomingHolidays.map((h) => (
                    <div
                      key={h.id}
                      className="flex items-center gap-3 rounded-[10px] border border-[#E6E8F0] bg-gradient-to-r from-[#EEF2FF]/70 to-[#F8F9FC] px-3 py-2.5"
                    >
                      <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-[8px] bg-white border border-[#C7D2FE] leading-none tnum">
                        <span className="text-[9.5px] font-bold text-[#4F46E5]">
                          {h.monthLabel}
                        </span>
                        <span className="mt-0.5 text-[14px] font-bold text-[#1E1B4B]">
                          {h.dayLabel}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#111827] truncate">
                          {h.name}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          {h.workplaceName ?? "All branches"} · Holiday
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {data.upcomingLeaves.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B7280]">
                    Upcoming leave
                  </p>
                  <ul className="divide-y divide-[#F1F3F8]">
                    {data.upcomingLeaves.map((l) => (
                      <li
                        key={l.id}
                        className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={cn(
                              "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold",
                              avatarTone(l.employeeName),
                            )}
                          >
                            {initials(l.employeeName)}
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold text-[#111827] truncate">
                              {l.employeeName}
                            </p>
                            <p className="text-[11px] text-[#6B7280] truncate">
                              {l.workplaceName} · {l.leaveTypeName}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-[6px] bg-[#FFF7ED] border border-[#FED7AA] px-2 py-0.5 text-[10.5px] font-semibold text-[#9A3412] tnum">
                          {l.dateLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {data.upcomingHolidays.length === 0 &&
                data.upcomingLeaves.length === 0 && (
                  <p className="text-[12.5px] text-[#6B7280]">
                    No upcoming holidays or scheduled leave.
                  </p>
                )}
            </div>
          </section>

          {/* 2×2 Quick Actions */}
          <section className="keka-card p-4">
            <h2 className="text-[13px] font-semibold text-[#111827] mb-3">
              Quick actions
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { label: "Schedule week", href: "/rosters", Icon: IconCalendar, tone: "bg-[#EEF2FF] text-[#4F46E5]" },
                { label: "Staff directory", href: "/employees", Icon: IconUsers, tone: "bg-[#ECFDF5] text-[#059669]" },
                { label: "Attendance rules", href: "/policies", Icon: IconSliders, tone: "bg-[#F0F9FF] text-[#0284C7]" },
                { label: "Shared kiosk", href: "/kiosk/admin", Icon: IconTablet, tone: "bg-[#FFF7ED] text-[#EA580C]" },
              ].map(({ label, href, Icon, tone }) => (
                <Link
                  key={href}
                  href={href}
                  className="keka-card-interactive flex flex-col gap-2 rounded-[10px] border border-[#E6E8F0] bg-[#FAFBFD] p-3"
                >
                  <span className={cn("flex h-8 w-8 items-center justify-center rounded-[8px]", tone)}>
                    <Icon size={16} />
                  </span>
                  <span className="flex items-center justify-between text-[12px] font-semibold text-[#111827]">
                    {label}
                    <IconArrowRight size={12} className="text-[#9CA3AF]" />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Silky Slide-Over Approval Drawer */}
      {activeApproval && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          data-testid="keka-approval-drawer"
        >
          <button
            type="button"
            aria-label="Close drawer"
            onClick={() => setActiveApproval(null)}
            className="absolute inset-0 bg-[#0F172A]/45 backdrop-blur-[2px]"
          />
          <div className="animate-drawer relative z-10 flex h-full w-full max-w-[440px] flex-col bg-white shadow-2xl border-l border-[#E6E8F0]">
            <header className="flex items-start justify-between gap-3 border-b border-[#ECEEF5] px-6 py-4 bg-[#F8F9FC]">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm font-bold",
                    avatarTone(activeApproval.employeeName),
                  )}
                >
                  {initials(activeApproval.employeeName)}
                </span>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-bold text-[#111827] truncate">
                    {activeApproval.employeeName}
                  </h2>
                  <p className="text-[12px] text-[#6B7280] tnum">
                    {activeApproval.workplaceName} · {activeApproval.dateLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close approval drawer"
                onClick={() => setActiveApproval(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#E0E4F0] bg-white text-[#4B5563] hover:text-[#111827]"
              >
                <IconX size={16} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-[13px]">
              <div
                className={cn(
                  "rounded-[11px] border p-4",
                  activeApproval.isShortStaffed
                    ? "border-[#FECACA] bg-[#FEF2F2]"
                    : "border-[#C7D2FE] bg-[#EEF2FF]/70",
                )}
              >
                <p className="text-[14px] font-semibold text-[#111827]">
                  {activeApproval.title}
                </p>
                <p
                  className={cn(
                    "mt-1 text-[12px] font-semibold tnum",
                    activeApproval.isShortStaffed ? "text-[#991B1B]" : "text-[#4338CA]",
                  )}
                >
                  {activeApproval.impactLine}
                </p>
                <p className="mt-1.5 text-[12px] text-[#4B5563] tnum">
                  {activeApproval.windowLabel}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-[12px]">
                <div className="rounded-[10px] border border-[#E6E8F0] p-3">
                  <dt className="text-[11px] text-[#6B7280]">Status</dt>
                  <dd className="mt-0.5 font-semibold text-[#111827]">
                    {activeApproval.status}
                  </dd>
                </div>
                {activeApproval.balanceLabel && (
                  <div className="rounded-[10px] border border-[#E6E8F0] p-3">
                    <dt className="text-[11px] text-[#6B7280]">Balance</dt>
                    <dd className="mt-0.5 font-semibold text-[#111827] tnum">
                      {activeApproval.balanceLabel}
                    </dd>
                  </div>
                )}
              </dl>

              <div>
                <p className="text-[11.5px] font-semibold text-[#4B5563]">
                  Employee note
                </p>
                <p className="mt-1.5 rounded-[9px] bg-[#F8F9FC] border border-[#E6E8F0] px-3.5 py-2.5 text-[#111827]">
                  {activeApproval.reason || "No note provided."}
                </p>
              </div>

              {activeApproval.availableStaffNames.length > 0 && (
                <div>
                  <p className="text-[11.5px] font-semibold text-[#4B5563]">
                    Available team
                  </p>
                  <p className="mt-1 text-[13px] text-[#111827]">
                    {activeApproval.availableStaffNames.join(", ")}
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="keka-drawer-note"
                  className="block text-[11.5px] font-semibold text-[#4B5563]"
                >
                  Decision note
                </label>
                <textarea
                  id="keka-drawer-note"
                  rows={2}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Optional to approve, helpful when declining…"
                  className="mt-1.5 w-full rounded-[9px] border border-[#D1D5E2] px-3 py-2 text-[13px] focus:border-[#4F46E5] focus:outline-none"
                />
              </div>

              {feedback && (
                <p
                  role={feedback.tone === "err" ? "alert" : "status"}
                  className={cn(
                    "rounded-[8px] px-3 py-2 text-[12px] font-semibold",
                    feedback.tone === "ok"
                      ? "bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]"
                      : "bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]",
                  )}
                >
                  {feedback.msg}
                </p>
              )}
            </div>

            <footer className="border-t border-[#ECEEF5] bg-[#F8F9FC] px-6 py-4 flex items-center justify-between gap-2">
              {activeApproval.isPending ? (
                <div className="flex flex-1 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submitDecision(activeApproval, "APPROVE")}
                    className="flex-1 h-[40px] rounded-[9px] bg-[#4F46E5] px-4 text-[13px] font-semibold text-white hover:bg-[#4338CA] disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submitDecision(activeApproval, "REJECT")}
                    className="h-[40px] rounded-[9px] border border-[#FECACA] bg-white px-4 text-[13px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    Decline
                  </button>
                </div>
              ) : activeApproval.kind === "leave" &&
                activeApproval.status === "Approved" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submitDecision(activeApproval, "APPROVE_CANCEL")}
                  className="h-[40px] rounded-[9px] border border-[#FECACA] bg-white px-4 text-[13px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                >
                  Cancel &amp; restore balance
                </button>
              ) : (
                <span className="text-[12px] text-[#6B7280]">Recorded</span>
              )}
              <Link
                href={activeApproval.kind === "leave" ? "/leave" : "/attendance/review"}
                className="text-[12px] font-semibold text-[#4F46E5] hover:underline whitespace-nowrap"
              >
                Full inbox →
              </Link>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
