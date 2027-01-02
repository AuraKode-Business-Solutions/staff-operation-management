"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import {
  IconArrowRight,
  IconCalendar,
  IconCheck,
  IconClock,
  IconMapPin,
  IconUsers,
  IconX,
} from "@/components/icons";

export interface LiveShiftRow {
  id: string;
  employeeName: string;
  employeeCode: string;
  workplaceId: string;
  workplaceName: string;
  shiftName: string;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  crossesMidnight: boolean;
  status: "WORKING" | "ON_BREAK" | "EXPECTED" | "ON_LEAVE" | "DONE";
  statusDetail: string;
  clockInLabel: string | null;
}

export interface ApprovalDrawerItem {
  id: string;
  recordId: string;
  kind: "leave" | "attendance";
  workplaceId: string;
  workplaceName: string;
  employeeName: string;
  employeeCode: string;
  status: string;
  isPending: boolean;
  headline: string;
  coverageSummary: string;
  isShortStaffed: boolean;
  dateLabel: string;
  windowLabel: string;
  reason: string;
  balanceLabel?: string | null;
  usesLabel?: string | null;
  decisionNote?: string | null;
  reviewedByName?: string | null;
  punchSummary?: string | null;
  requestedMinutes?: number | null;
  coverageDetails?: Array<{
    date: string;
    workingCount: number;
    requiredCount: number;
    names: string[];
    onLeaveNames: string[];
    isShortStaffed: boolean;
  }>;
}

export interface BranchCoverageRow {
  id: string;
  name: string;
  code: string;
  timezone: string;
  geofenceRadiusMeters: number;
  scheduled: number;
  working: number;
  onBreak: number;
  onLeave: number;
  waiting: number;
}

export interface UpcomingDayRow {
  dateIso: string;
  dayShort: string;
  dateNum: string;
  workplaceId: string;
  workplaceName: string;
  shiftCount: number;
  offCount: number;
  leaveCount: number;
  holidayName: string | null;
  shiftNames: string[];
}

interface OwnerDashboardClientProps {
  organizationName: string;
  workplaceScopedName: string | null;
  isManager: boolean;
  readableDate: string;
  todayIso: string;
  branches: BranchCoverageRow[];
  liveShifts: LiveShiftRow[];
  approvals: ApprovalDrawerItem[];
  upcomingDays: UpcomingDayRow[];
  staffCount: number;
  setupDoneCount: number;
  setupTotalCount: number;
}

function initials(name: string): string {
  const parts = name.replace(/\([^)]*\)/g, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SO";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

const SHIFT_STATUS_ORDER: Record<LiveShiftRow["status"], number> = {
  WORKING: 0,
  ON_BREAK: 1,
  EXPECTED: 2,
  ON_LEAVE: 3,
  DONE: 4,
};

const SHIFT_STATUS_META: Record<
  LiveShiftRow["status"],
  { label: string; dot: string; badge: string }
> = {
  WORKING: {
    label: "Working",
    dot: "bg-[#34d399] shadow-[0_0_8px_rgba(52,211,153,0.65)]",
    badge: "bg-emerald-400/15 text-emerald-200 border-emerald-300/25",
  },
  ON_BREAK: {
    label: "On break",
    dot: "bg-[#fbbf24] shadow-[0_0_8px_rgba(251,191,36,0.55)]",
    badge: "bg-amber-400/15 text-amber-200 border-amber-300/25",
  },
  EXPECTED: {
    label: "Expected",
    dot: "bg-[#4fd1c5]",
    badge: "bg-teal-400/15 text-teal-100 border-[#A5B4FC]/25",
  },
  ON_LEAVE: {
    label: "On leave",
    dot: "bg-[#93c5fd]",
    badge: "bg-sky-400/15 text-sky-200 border-sky-300/25",
  },
  DONE: {
    label: "Complete",
    dot: "bg-white/40",
    badge: "bg-white/[0.08] text-[#b4c8c5] border-white/[0.14]",
  },
};

export function OwnerDashboardClient(props: OwnerDashboardClientProps) {
  const router = useRouter();
  const [selectedBranchId, setSelectedBranchId] = useState<string>("ALL");
  const [switchFlash, setSwitchFlash] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<"auto" | "pending" | "all">("auto");
  const [activeApproval, setActiveApproval] = useState<ApprovalDrawerItem | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [busyDecision, setBusyDecision] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  // Focus & Escape handling for Approval Drawer
  useEffect(() => {
    if (!activeApproval) return;
    drawerCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveApproval(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeApproval]);

  function selectBranch(nextId: string) {
    setSelectedBranchId(nextId);
    const label =
      nextId === "ALL"
        ? "All branches"
        : props.branches.find((b) => b.id === nextId)?.name ?? "Branch";
    setSwitchFlash(`Showing ${label}`);
    window.setTimeout(() => {
      setSwitchFlash((curr) => (curr === `Showing ${label}` ? null : curr));
    }, 1800);
  }

  const filteredBranches = useMemo(
    () =>
      selectedBranchId === "ALL"
        ? props.branches
        : props.branches.filter((b) => b.id === selectedBranchId),
    [props.branches, selectedBranchId],
  );

  const filteredShifts = useMemo(
    () =>
      props.liveShifts
        .filter((s) => selectedBranchId === "ALL" || s.workplaceId === selectedBranchId)
        .slice()
        .sort((a, b) => SHIFT_STATUS_ORDER[a.status] - SHIFT_STATUS_ORDER[b.status]),
    [props.liveShifts, selectedBranchId],
  );

  const scopedApprovals = useMemo(
    () =>
      props.approvals.filter(
        (a) => selectedBranchId === "ALL" || a.workplaceId === selectedBranchId,
      ),
    [props.approvals, selectedBranchId],
  );

  const pendingApprovals = useMemo(
    () => scopedApprovals.filter((a) => a.isPending),
    [scopedApprovals],
  );

  const shownApprovals = useMemo(() => {
    if (queueFilter === "pending") return pendingApprovals;
    if (queueFilter === "all") return scopedApprovals;
    return pendingApprovals.length > 0 ? pendingApprovals : scopedApprovals.slice(0, 4);
  }, [queueFilter, pendingApprovals, scopedApprovals]);

  const showingRecentFallback =
    queueFilter === "auto" && pendingApprovals.length === 0 && scopedApprovals.length > 0;

  // Group upcoming shifts by dateIso across filtered branches
  const upcomingGrouped = useMemo(() => {
    const map = new Map<
      string,
      {
        dateIso: string;
        dayShort: string;
        dateNum: string;
        shiftCount: number;
        offCount: number;
        leaveCount: number;
        holidayName: string | null;
        shiftNames: Set<string>;
        branchNames: Set<string>;
      }
    >();
    for (const row of props.upcomingDays) {
      if (selectedBranchId !== "ALL" && row.workplaceId !== selectedBranchId) continue;
      const existing = map.get(row.dateIso);
      if (!existing) {
        map.set(row.dateIso, {
          dateIso: row.dateIso,
          dayShort: row.dayShort,
          dateNum: row.dateNum,
          shiftCount: row.shiftCount,
          offCount: row.offCount,
          leaveCount: row.leaveCount,
          holidayName: row.holidayName,
          shiftNames: new Set(row.shiftNames),
          branchNames: new Set([row.workplaceName]),
        });
      } else {
        existing.shiftCount += row.shiftCount;
        existing.offCount += row.offCount;
        existing.leaveCount += row.leaveCount;
        if (!existing.holidayName && row.holidayName) existing.holidayName = row.holidayName;
        for (const s of row.shiftNames) existing.shiftNames.add(s);
        existing.branchNames.add(row.workplaceName);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
      .slice(0, 6);
  }, [props.upcomingDays, selectedBranchId]);

  const shiftStats = useMemo(() => {
    return {
      working: filteredShifts.filter((s) => s.status === "WORKING").length,
      onBreak: filteredShifts.filter((s) => s.status === "ON_BREAK").length,
      expected: filteredShifts.filter((s) => s.status === "EXPECTED").length,
      onLeave: filteredShifts.filter((s) => s.status === "ON_LEAVE").length,
      done: filteredShifts.filter((s) => s.status === "DONE").length,
    };
  }, [filteredShifts]);

  function openDrawer(item: ApprovalDrawerItem) {
    setActiveApproval(item);
    setDecisionNote("");
    setDrawerError(null);
    setDrawerNotice(null);
  }

  async function submitDrawerDecision(action: string) {
    if (!activeApproval) return;
    setBusyDecision(true);
    setDrawerError(null);
    setDrawerNotice(null);
    try {
      const isLeave = activeApproval.kind === "leave";
      const url = isLeave
        ? `/api/v1/leave/${activeApproval.recordId}/review`
        : `/api/v1/attendance/requests/${activeApproval.recordId}/review`;
      const payload = isLeave
        ? { action, decisionNote: decisionNote.trim() || undefined }
        : {
            decision: action === "APPROVE" ? "APPROVE" : "REJECT",
            decisionNote: decisionNote.trim() || "Reviewed from Owner dashboard",
          };
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setDrawerError(body.error?.message ?? "Could not save decision.");
        return;
      }
      setDrawerNotice(
        action === "APPROVE"
          ? "Decision saved — approved."
          : action === "APPROVE_CANCEL"
            ? "Leave cancelled and balance restored once."
            : "Decision saved — declined.",
      );
      router.refresh();
      window.setTimeout(() => {
        setActiveApproval(null);
      }, 900);
    } finally {
      setBusyDecision(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      {/* Top Context & Interactive Branch Switcher Bar */}
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between border-b border-[var(--border)] pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)] tnum">
            <span>{props.organizationName}</span>
            <span aria-hidden="true">·</span>
            <span>{props.readableDate}</span>
            {switchFlash && (
              <span
                role="status"
                className="ml-1 inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] border border-[var(--color-teal-border)] px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-[var(--color-teal-ink)] animate-receipt"
              >
                <IconCheck size={10} />
                {switchFlash}
              </span>
            )}
          </div>
          <h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-[-0.03em] text-[var(--text-primary)] lg:text-[30px]">
            {props.isManager
              ? `${props.workplaceScopedName ?? "Branch"} operations`
              : "Operations overview"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Interactive Branch Switcher Pills */}
          {!props.isManager && props.branches.length > 1 && (
            <div
              role="group"
              aria-label="Filter dashboard by branch"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-inset)]/70 p-0.5"
            >
              <button
                type="button"
                aria-pressed={selectedBranchId === "ALL"}
                onClick={() => selectBranch("ALL")}
                className={cn(
                  "rounded-[6px] px-2.5 py-1.5 text-xs font-semibold transition-all",
                  selectedBranchId === "ALL"
                    ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(19,32,30,0.08)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                All ({props.branches.length})
              </button>
              {props.branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={selectedBranchId === b.id}
                  onClick={() => selectBranch(b.id)}
                  className={cn(
                    "rounded-[6px] px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap",
                    selectedBranchId === b.id
                      ? "bg-[var(--surface)] text-[var(--color-teal-ink)] shadow-[0_1px_2px_rgba(19,32,30,0.08)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {b.name}
                </button>
              ))}
            </div>
          )}

          <Link
            href="/rosters"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] transition-colors whitespace-nowrap"
          >
            <IconCalendar size={14} />
            Open roster
          </Link>
          {!props.isManager && (
            <Link
              href="/employees"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
            >
              <IconUsers size={14} />
              Add staff
            </Link>
          )}
        </div>
      </header>

      {/* ASYMMETRIC BENTO GRID */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5 items-stretch">
        {/* ROW 1 — LEFT (8 cols desktop): Signature Smoked-Glass Live Shift Board */}
        <section
          aria-label="Live shift board"
          className="order-2 lg:order-1 lg:col-span-8 smoked-glass-focal rounded-[var(--radius-bento)] p-5 lg:p-6 text-[#f1f6f5] flex flex-col justify-between gap-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.11] pb-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#7dd3c8]">
                Live shift board
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-white">
                  {selectedBranchId === "ALL"
                    ? "Who’s on shift today"
                    : `${filteredBranches[0]?.name ?? "Branch"} today`}
                </h2>
                <span className="text-xs text-[#C7D2FE] tnum">
                  {filteredShifts.length} scheduled &amp; active entries
                </span>
              </div>
            </div>

            {/* Compact inline live shift breakdown (NOT equal KPI boxes) */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs tnum">
              <span className="inline-flex items-center gap-1.5 text-emerald-200 font-semibold">
                <span className="h-2 w-2 rounded-full bg-[#34d399]" />
                {shiftStats.working} working
              </span>
              <span className="inline-flex items-center gap-1.5 text-amber-200 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#fbbf24]" />
                {shiftStats.onBreak} on break
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#c5dad6] font-medium">
                <span className="h-2 w-2 rounded-full bg-[#4fd1c5]" />
                {shiftStats.expected} next
              </span>
              <span className="inline-flex items-center gap-1.5 text-sky-200 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#93c5fd]" />
                {shiftStats.onLeave} leave
              </span>
            </div>
          </div>

          {filteredShifts.length === 0 ? (
            <div className="rounded-[var(--radius-panel)] border border-white/[0.10] bg-white/[0.04] px-5 py-8 text-center">
              <p className="text-sm font-semibold text-white">
                No shifts published for today
              </p>
              <p className="mt-1 text-xs text-[#C7D2FE]">
                Publish today&apos;s roster so your team appears here live.
              </p>
              <Link
                href="/rosters"
                className="mt-4 inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-white px-3.5 py-2 text-xs font-semibold text-[#0b2023] hover:bg-[#e8f1ef]"
              >
                Open weekly roster
                <IconArrowRight size={13} />
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {filteredShifts.slice(0, 7).map((row) => {
                const meta = SHIFT_STATUS_META[row.status];
                return (
                  <li
                    key={row.id}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.16] bg-white/[0.08] text-xs font-semibold text-white">
                        {initials(row.employeeName)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-white truncate">
                          {row.employeeName}
                        </p>
                        <p className="text-[11px] text-[#C7D2FE] truncate">
                          {row.workplaceName} · {row.shiftName}
                          {row.statusDetail ? ` · ${row.statusDetail}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 sm:shrink-0 ml-12 sm:ml-0">
                      <div className="text-right tnum">
                        <p className="text-[13px] font-semibold text-white">
                          {row.startTimeLocal && row.endTimeLocal
                            ? `${row.startTimeLocal}–${row.endTimeLocal}`
                            : "Flex / Unscheduled"}
                          {row.crossesMidnight ? " +1d" : ""}
                        </p>
                        {row.clockInLabel && (
                          <p className="text-[10px] text-[#8fb8b2]">
                            In {row.clockInLabel}
                          </p>
                        )}
                      </div>
                      <span
                        className={cn(
                          "inline-flex min-w-[84px] items-center justify-center gap-1.5 rounded-[6px] border px-2 py-1 text-[11px] font-semibold",
                          meta.badge,
                        )}
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
                        {meta.label}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.09] pt-3 text-xs text-[#C7D2FE]">
            <span className="tnum">
              {props.staffCount} active staff · Setup {props.setupDoneCount}/{props.setupTotalCount}
            </span>
            <Link
              href="/rosters"
              className="inline-flex items-center gap-1 font-semibold text-[#7dd3c8] hover:text-white transition-colors"
            >
              Manage schedule
              <IconArrowRight size={13} />
            </Link>
          </div>
        </section>

        {/* ROW 1 — RIGHT (4 cols desktop; FIRST on mobile!): Compact Approval Queue */}
        <aside
          aria-label="Approval queue"
          className="order-1 lg:order-2 lg:col-span-4 bento-surface flex flex-col justify-between overflow-hidden"
        >
          <div>
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] px-5 py-4 bg-[var(--surface-low)]">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  Approval queue
                </p>
                <h2 className="mt-0.5 text-[16px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  {pendingApprovals.length > 0
                    ? `${pendingApprovals.length} waiting for you`
                    : "Recent requests"}
                </h2>
              </div>
              <span
                className={cn(
                  "rounded-[6px] border px-2 py-0.5 text-[11px] font-semibold tnum",
                  pendingApprovals.length > 0
                    ? "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
                    : "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]",
                )}
              >
                {pendingApprovals.length > 0 ? `${pendingApprovals.length} pending` : "All clear"}
              </span>
            </div>

            {showingRecentFallback && (
              <p className="border-b border-[var(--border)] bg-[var(--surface-subtle)]/60 px-5 py-2 text-[11px] text-[var(--text-secondary)]">
                Nothing pending right now — tap any recent decision to inspect coverage or adjust.
              </p>
            )}

            {shownApprovals.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  Inbox is clear
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  New leave and attendance requests for this branch will appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {shownApprovals.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-testid={`dashboard-approval-${item.recordId}`}
                      onClick={() => openDrawer(item)}
                      className={cn(
                        "w-full px-5 py-3.5 text-left transition-colors hover:bg-[var(--surface-low)] flex items-start justify-between gap-3",
                        item.isPending && item.isShortStaffed
                          ? "border-l-[3px] border-l-[var(--color-warn-dot)]"
                          : "",
                      )}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                          {item.headline}
                        </p>
                        <p
                          className={cn(
                            "mt-1 text-xs tnum",
                            item.isShortStaffed
                              ? "font-semibold text-[var(--warn-text)]"
                              : "text-[var(--text-secondary)]",
                          )}
                        >
                          {item.coverageSummary}
                        </p>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)] tnum">
                          {item.workplaceName} · {item.dateLabel}
                        </p>
                      </div>
                      <span className="mt-0.5 shrink-0 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--color-teal-ink)]">
                        Open
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-low)] px-5 py-3 text-xs">
            <button
              type="button"
              onClick={() =>
                setQueueFilter((prev) => (prev === "all" ? "auto" : "all"))
              }
              className="font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {queueFilter === "all" ? "Show urgent" : `View all (${scopedApprovals.length})`}
            </button>
            <Link
              href="/leave"
              className="font-semibold text-[var(--accent)] hover:underline"
            >
              Full inbox →
            </Link>
          </div>
        </aside>

        {/* ROW 2 — LEFT (5 cols desktop): Opaque Branch Coverage Table / Mobile Expandable Accordions */}
        <section
          aria-label="Branch coverage"
          className="order-3 lg:col-span-5 bento-surface overflow-hidden"
        >
          <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5 bg-[var(--surface-low)]">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                Coverage by location
              </p>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Branch breakdown
              </h2>
            </div>
            <Link
              href="/workplaces"
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              Manage →
            </Link>
          </div>

          {/* Desktop / Tablet Opaque Data Table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="min-w-full divide-y divide-[var(--border)] text-[13px]">
              <thead className="bg-[var(--surface-subtle)]/60 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-2.5 text-left whitespace-nowrap">Branch</th>
                  <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Sched.</th>
                  <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Live</th>
                  <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Leave</th>
                  <th className="px-5 py-2.5 text-right whitespace-nowrap">Queue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)] bg-[var(--surface)]">
                {filteredBranches.map((b) => {
                  const pct =
                    b.scheduled > 0
                      ? Math.min(100, Math.round((b.working / b.scheduled) * 100))
                      : 0;
                  return (
                    <tr key={b.id} className="hover:bg-[var(--surface-low)] transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <IconMapPin size={14} className="text-[var(--accent)] shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--text-primary)] truncate">
                              {b.name}
                            </p>
                            <div className="mt-1 flex items-center gap-2">
                              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-inset)]">
                                <div
                                  className="h-full bg-[var(--accent)] rounded-full transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-[var(--text-muted)] tnum">
                                {b.geofenceRadiusMeters} m
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-2.5 py-3.5 text-right text-[var(--text-secondary)] tnum font-medium">
                        {b.scheduled}
                      </td>
                      <td className="px-2.5 py-3.5 text-right font-semibold text-[var(--text-primary)] tnum">
                        {b.working}
                      </td>
                      <td className="px-2.5 py-3.5 text-right text-[var(--text-secondary)] tnum">
                        {b.onLeave}
                      </td>
                      <td className="px-5 py-3.5 text-right tnum">
                        {b.waiting > 0 ? (
                          <span className="rounded-[6px] border border-[var(--color-warn-border)] bg-[var(--warn-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--warn-text)]">
                            {b.waiting}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">0</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Expandable Branch Details */}
          <div className="divide-y divide-[var(--border)] sm:hidden">
            {filteredBranches.map((b) => (
              <details key={b.id} className="group">
                <summary className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-[var(--text-primary)]">
                  <span className="flex items-center gap-2 min-w-0">
                    <IconMapPin size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="truncate">{b.name}</span>
                  </span>
                  <span className="text-xs font-medium text-[var(--text-secondary)] tnum">
                    {b.working}/{b.scheduled} live
                  </span>
                </summary>
                <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] bg-[var(--surface-low)] px-4 py-3 text-center text-xs tnum">
                  <div>
                    <p className="text-[10px] uppercase text-[var(--text-muted)]">Leave</p>
                    <p className="font-semibold text-[var(--text-primary)]">{b.onLeave}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-[var(--text-muted)]">Waiting</p>
                    <p className="font-semibold text-[var(--text-primary)]">{b.waiting}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-[var(--text-muted)]">Geofence</p>
                    <p className="font-semibold text-[var(--text-primary)]">{b.geofenceRadiusMeters} m</p>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </section>

        {/* ROW 2 — RIGHT (7 cols desktop): Upcoming Shifts Ledger (Next 6 Days) */}
        <section
          aria-label="Upcoming shifts"
          className="order-4 lg:col-span-7 bento-surface overflow-hidden"
        >
          <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5 bg-[var(--surface-low)]">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                Next 6 days
              </p>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Upcoming shifts &amp; holidays
              </h2>
            </div>
            <Link
              href="/rosters"
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              Weekly planner →
            </Link>
          </div>

          {upcomingGrouped.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
              No upcoming published shifts yet. Open the weekly roster to plan ahead.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {upcomingGrouped.map((day) => (
                <div
                  key={day.dateIso}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px] transition-colors hover:bg-[var(--surface-low)]",
                    day.holidayName ? "bg-[var(--err-bg)]/35" : "",
                  )}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="flex w-11 shrink-0 flex-col items-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] py-1 leading-tight tnum">
                      <span className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                        {day.dayShort}
                      </span>
                      <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {day.dateNum}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-primary)] tnum">
                          {day.shiftCount} shift{day.shiftCount === 1 ? "" : "s"}
                        </span>
                        {day.holidayName && (
                          <span className="rounded-[5px] border border-[var(--color-err-border)] bg-[var(--err-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--err-text)]">
                            Holiday: {day.holidayName}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] truncate">
                        {Array.from(day.shiftNames).slice(0, 3).join(", ") || "Open day"}
                        {day.branchNames.size > 0
                          ? ` · ${Array.from(day.branchNames).join(", ")}`
                          : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs tnum shrink-0">
                    {day.offCount > 0 && (
                      <span className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-medium text-[var(--text-secondary)]">
                        {day.offCount} off
                      </span>
                    )}
                    {day.leaveCount > 0 && (
                      <span className="rounded-[6px] border border-[var(--color-info-border)] bg-[var(--info-bg)] px-2 py-0.5 font-semibold text-[var(--info-text)]">
                        {day.leaveCount} leave
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* INTERACTIVE APPROVAL DRAWER (Smoked backdrop + opaque readable decision panel) */}
      {activeApproval && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approval-drawer-title"
          data-testid="approval-drawer"
        >
          {/* Smoked glass backdrop */}
          <button
            type="button"
            aria-label="Close approval drawer"
            onClick={() => setActiveApproval(null)}
            className="absolute inset-0 bg-[#071518]/55 backdrop-blur-[3px]"
          />

          <div className="animate-drawer relative z-10 flex h-full w-full max-w-[460px] flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-low)] px-6 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--accent)]">
                  {activeApproval.kind === "leave" ? "Leave request" : "Attendance review"} · {activeApproval.workplaceName}
                </p>
                <h2
                  id="approval-drawer-title"
                  className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
                >
                  {activeApproval.employeeName}
                </h2>
                <p className="text-xs text-[var(--text-muted)] tnum">
                  {activeApproval.employeeCode} · {activeApproval.dateLabel}
                </p>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                aria-label="Close drawer"
                onClick={() => setActiveApproval(null)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
              >
                <IconX size={16} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Decision summary */}
              <div
                className={cn(
                  "rounded-[var(--radius-panel)] border p-4",
                  activeApproval.isShortStaffed
                    ? "border-[var(--color-warn-border)] bg-[var(--warn-bg)]"
                    : "border-[var(--border)] bg-[var(--surface-low)]",
                )}
              >
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {activeApproval.headline}
                </p>
                <p
                  className={cn(
                    "mt-1 text-xs tnum",
                    activeApproval.isShortStaffed
                      ? "font-semibold text-[var(--warn-text)]"
                      : "text-[var(--text-secondary)]",
                  )}
                >
                  {activeApproval.coverageSummary}
                </p>
                <p className="mt-2 text-xs text-[var(--text-secondary)] tnum">
                  <IconClock size={12} className="inline mr-1 -mt-0.5" />
                  {activeApproval.windowLabel}
                </p>
              </div>

              {/* Metadata grid */}
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] p-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Current status
                  </dt>
                  <dd className="mt-1 font-semibold text-[var(--text-primary)]">
                    {activeApproval.status}
                  </dd>
                </div>
                {activeApproval.balanceLabel && (
                  <div className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] p-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Remaining balance
                    </dt>
                    <dd className="mt-1 font-semibold text-[var(--text-primary)] tnum">
                      {activeApproval.balanceLabel}
                    </dd>
                    {activeApproval.usesLabel && (
                      <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                        {activeApproval.usesLabel}
                      </p>
                    )}
                  </div>
                )}
              </dl>

              {/* Reason / note */}
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Employee note
                </p>
                <p className="mt-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] px-3.5 py-2.5 text-sm text-[var(--text-primary)]">
                  {activeApproval.reason || "No note provided."}
                </p>
              </div>

              {activeApproval.punchSummary && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Original punch (preserved)
                  </p>
                  <p className="mt-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] tnum">
                    {activeApproval.punchSummary}
                  </p>
                </div>
              )}

              {/* Branch coverage breakdown */}
              {activeApproval.coverageDetails &&
                activeApproval.coverageDetails.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Branch coverage window
                    </p>
                    <div className="mt-2 space-y-2">
                      {activeApproval.coverageDetails.map((c) => (
                        <div
                          key={c.date}
                          className={cn(
                            "rounded-[var(--radius-control)] border p-3 text-xs",
                            c.isShortStaffed
                              ? "border-[var(--color-warn-border)] bg-[var(--warn-bg)]/60"
                              : "border-[var(--border)] bg-[var(--surface)]",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)] tnum">
                              {c.date}
                            </span>
                            <span
                              className={cn(
                                "rounded-[5px] px-1.5 py-0.5 text-[10px] font-semibold tnum",
                                c.isShortStaffed
                                  ? "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--color-warn-border)]"
                                  : "bg-[var(--ok-bg)] text-[var(--ok-text)] border border-[var(--color-ok-border)]",
                              )}
                            >
                              {c.workingCount} working
                              {c.requiredCount > 0 ? ` / ${c.requiredCount} min` : ""}
                            </span>
                          </div>
                          <p className="mt-1 text-[var(--text-secondary)]">
                            Available: {c.names.length > 0 ? c.names.join(", ") : "None scheduled"}
                            {c.onLeaveNames.length > 0
                              ? ` · On leave: ${c.onLeaveNames.join(", ")}`
                              : ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {activeApproval.reviewedByName && (
                <p className="text-xs text-[var(--text-muted)]">
                  Previously updated by{" "}
                  <strong className="text-[var(--text-primary)]">
                    {activeApproval.reviewedByName}
                  </strong>
                  {activeApproval.decisionNote
                    ? ` — "${activeApproval.decisionNote}"`
                    : ""}
                </p>
              )}

              <div>
                <label
                  htmlFor="drawer-decision-note"
                  className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]"
                >
                  Decision note
                </label>
                <textarea
                  id="drawer-decision-note"
                  rows={2}
                  placeholder="Optional to approve, recommended if declining or cancelling."
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  className="mt-1.5 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              {drawerError && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
                >
                  {drawerError}
                </div>
              )}
              {drawerNotice && (
                <div
                  role="status"
                  className="rounded-[var(--radius-control)] border border-[var(--color-ok-border)] bg-[var(--ok-bg)] px-3 py-2 text-xs font-medium text-[var(--ok-text)]"
                >
                  {drawerNotice}
                </div>
              )}
            </div>

            <footer className="border-t border-[var(--border)] bg-[var(--surface-low)] px-6 py-4 flex flex-wrap items-center justify-between gap-2">
              {activeApproval.isPending ? (
                <div className="flex flex-1 gap-2">
                  <button
                    type="button"
                    disabled={busyDecision}
                    onClick={() => void submitDrawerDecision("APPROVE")}
                    className="flex-1 min-h-[42px] rounded-[var(--radius-control)] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyDecision}
                    onClick={() => void submitDrawerDecision("REJECT")}
                    className="min-h-[42px] rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--err-text)] hover:bg-[var(--err-bg)] disabled:opacity-50"
                  >
                    Decline
                  </button>
                </div>
              ) : activeApproval.kind === "leave" &&
                activeApproval.status === "Approved" ? (
                <button
                  type="button"
                  disabled={busyDecision}
                  onClick={() => void submitDrawerDecision("APPROVE_CANCEL")}
                  className="min-h-[42px] rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--err-text)] hover:bg-[var(--err-bg)] disabled:opacity-50"
                >
                  Cancel &amp; restore balance
                </button>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">
                  Decision recorded
                </span>
              )}

              <Link
                href={
                  activeApproval.kind === "leave" ? "/leave" : "/attendance/review"
                }
                className="text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
              >
                Open full page →
              </Link>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
