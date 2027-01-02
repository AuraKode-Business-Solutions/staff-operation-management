"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type {
  OverviewApproval,
  OverviewStaffRow,
  OwnerOverviewData,
} from "@/modules/dashboard/load-owner-overview";
import { cn } from "@/lib/utils";
import { IconX } from "@/components/icons";

const TIMELINE_START_MIN = 6 * 60; // 06:00
const TIMELINE_END_MIN = 26 * 60; // 02:00 (+1d) = 20-hour operational day
const TIMELINE_SPAN = TIMELINE_END_MIN - TIMELINE_START_MIN;
const HOUR_TICKS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26];

function clampPct(min: number): number {
  return Math.max(0, Math.min(100, ((min - TIMELINE_START_MIN) / TIMELINE_SPAN) * 100));
}

function formatHourTick(h: number): string {
  const norm = h >= 24 ? h - 24 : h;
  return `${String(norm).padStart(2, "0")}:00`;
}

export function DesignDirectionB({
  data,
}: {
  data: OwnerOverviewData;
}) {
  const router = useRouter();
  const [branchFilter, setBranchFilter] = useState<string>("ALL");
  const [openApproval, setOpenApproval] = useState<OverviewApproval | null>(null);
  const [mobileDecisionsOpen, setMobileDecisionsOpen] = useState(false);
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string } | null>(null);

  const filteredBranches = useMemo(
    () =>
      data.branches.filter(
        (b) => branchFilter === "ALL" || b.id === branchFilter,
      ),
    [data.branches, branchFilter],
  );

  const scopedApprovals = useMemo(
    () =>
      data.approvals.filter(
        (a) => branchFilter === "ALL" || a.workplaceId === branchFilter,
      ),
    [data.approvals, branchFilter],
  );

  const pendingCount = scopedApprovals.filter((a) => a.isPending).length;

  // Position current time line inside 06:00 -> 02:00 (+1d)
  const nowMinutesAdjusted =
    data.currentTimeMinutes < 3 * 60
      ? data.currentTimeMinutes + 1440
      : data.currentTimeMinutes;
  const nowPct = clampPct(nowMinutesAdjusted);

  function selectApproval(ap: OverviewApproval) {
    setOpenApproval(ap);
    setMobileDecisionsOpen(true);
    setDecisionNote("");
    setFeedback(null);
  }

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
              decisionNote: decisionNote.trim() || "Reviewed from shift board",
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
            ? "Approved."
            : action === "APPROVE_CANCEL"
              ? "Cancelled and balance restored once."
              : "Declined.",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const barStyle = (row: OverviewStaffRow) => {
    if (row.state === "WORKING") {
      return "bg-[#14532D] text-white border-[#0F3F22]";
    }
    if (row.state === "ON_BREAK") {
      return "bg-[#92400E] text-white border-[#78350F]";
    }
    if (row.state === "ON_LEAVE") {
      return "text-[#78350F] border-[#D97706] bg-[#FEF3C7]";
    }
    if (row.state === "COMPLETE") {
      return "bg-[#E7E3D8] text-[#57534E] border-[#CBC4B4]";
    }
    return "bg-white text-[#1C1917] border-[#78716C]";
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F1EA] text-[#1C1917]">
      {/* NO left sidebar — pure horizontal espresso command bar maximizes timeline width */}
      <header className="sticky top-0 z-30 h-[52px] flex items-center justify-between gap-3 bg-[#1C1917] text-[#FAFAF9] px-4 lg:px-6 border-b border-[#292524]">
        <div className="flex items-center gap-6 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="h-2 w-2 rounded-full bg-[#EA580C]" aria-hidden="true" />
            <span className="text-[13px] font-semibold tracking-[-0.01em] truncate">
              {data.organizationName}
            </span>
          </div>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-5 text-[12px]">
            <Link href="/home" className="font-semibold text-white border-b-2 border-[#EA580C] py-[16px]">
              Shift board
            </Link>
            <Link href="/rosters" className="text-[#A8A29E] hover:text-white">
              Roster
            </Link>
            <Link href="/leave" className="text-[#A8A29E] hover:text-white">
              Leave
            </Link>
            <Link href="/employees" className="text-[#A8A29E] hover:text-white">
              Staff
            </Link>
            <Link href="/help" className="text-[#A8A29E] hover:text-white">
              How to use
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline font-mono text-[12px] text-[#D6D3D1] tnum">
            {data.dateShort} ·{" "}
            <strong className="text-[#FB923C]">{data.currentTimeLabel}</strong>
          </span>

          <select
            aria-label="Branch filter"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="h-[30px] rounded-[4px] border border-[#44403C] bg-[#292524] px-2 text-[12px] font-medium text-[#FAFAF9] focus:border-[#EA580C] focus:outline-none"
          >
            <option value="ALL">All branches</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setMobileDecisionsOpen(true)}
            className="lg:hidden rounded-[4px] bg-[#EA580C] px-2.5 py-1 text-[12px] font-semibold text-white tnum"
          >
            Decisions ({scopedApprovals.length})
          </button>
        </div>
      </header>

      {/* Main Split: Wide Workday Timeline Canvas + Compact Right Decisions Rail */}
      <div className="flex-1 flex flex-col lg:flex-row min-w-0">
        {/* WORKDAY TIMELINE */}
        <main className="flex-1 min-w-0 flex flex-col">
          {/* Sub-toolbar legend — quiet, restrained */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDD7CB] bg-[#ECE8DF] px-4 lg:px-6 py-2 text-[12px] text-[#44403C]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-3.5 bg-[#14532D] inline-block" />
                Working now
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-3.5 bg-white border border-[#78716C] inline-block" />
                Scheduled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-3.5 border border-[#D97706] inline-block"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(45deg, #FEF3C7, #FEF3C7 3px, #F59E0B 3px, #F59E0B 4.5px)",
                  }}
                />
                Leave overlap
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-[2px] bg-[#C2410C] inline-block" />
                Now ({data.currentTimeLabel})
              </span>
            </div>

            <Link
              href="/rosters"
              className="text-[12px] font-semibold text-[#1C1917] underline underline-offset-4 hover:text-[#C2410C]"
            >
              Edit schedule
            </Link>
          </div>

          {/* DESKTOP & TABLET HORIZONTAL WORKDAY TIMELINE */}
          <div className="hidden md:block flex-1 overflow-x-auto px-4 lg:px-6 py-5">
            <div className="min-w-[820px] border border-[#D6CFC0] bg-white">
              {/* Hour axis header */}
              <div className="grid grid-cols-[196px_1fr] border-b border-[#D6CFC0] bg-[#FAF8F4]">
                <div className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#57534E] border-r border-[#D6CFC0]">
                  Branch / Staff
                </div>
                <div className="relative h-9">
                  {HOUR_TICKS.map((h) => {
                    const pct = clampPct(h * 60);
                    const tooCloseToNow = Math.abs(h * 60 - nowMinutesAdjusted) < 55;
                    if (tooCloseToNow) return null;
                    return (
                      <span
                        key={h}
                        style={{ left: `${pct}%` }}
                        className={cn(
                          "absolute top-2.5 -translate-x-1/2 font-mono text-[10px] text-[#57534E] tnum",
                          h === 6 && "translate-x-1",
                          h === 26 && "-translate-x-[90%]",
                        )}
                      >
                        {formatHourTick(h)}
                      </span>
                    );
                  })}
                  {/* Current time flag on axis */}
                  <span
                    style={{ left: `${nowPct}%` }}
                    className="absolute bottom-0 -translate-x-1/2 bg-[#C2410C] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white tnum"
                  >
                    {data.currentTimeLabel}
                  </span>
                </div>
              </div>

              {/* Branch Swimlanes */}
              {filteredBranches.map((branch) => {
                const rows = data.staffRows.filter(
                  (r) => r.workplaceId === branch.id,
                );
                const branchApprovals = scopedApprovals.filter(
                  (a) => a.workplaceId === branch.id,
                );
                const pinnedApproval =
                  branchApprovals.find((a) => a.isPending) ??
                  branchApprovals.find((a) => a.isShortStaffed) ??
                  null;

                return (
                  <div key={branch.id} className="border-b last:border-b-0 border-[#D6CFC0]">
                    {/* Branch swimlane header with anchored coverage pin */}
                    <div className="grid grid-cols-[196px_1fr] border-b border-[#E5E0D5] bg-[#F4F1EA]">
                      <div className="px-4 py-2 border-r border-[#D6CFC0]">
                        <p className="text-[12px] font-semibold text-[#1C1917] truncate">
                          {branch.name}
                        </p>
                        <p className="text-[11px] text-[#57534E] tnum">
                          {branch.workingCount} live · {branch.scheduledCount} sched.
                        </p>
                      </div>
                      <div className="relative h-[42px]">
                        {/* Subtle hour guides */}
                        {HOUR_TICKS.map((h) => (
                          <span
                            key={h}
                            style={{ left: `${clampPct(h * 60)}%` }}
                            className="absolute inset-y-0 w-px bg-[#E5E0D5]"
                          />
                        ))}
                        {/* Anchored coverage/decision pin */}
                        {pinnedApproval && pinnedApproval.anchorHour !== null && (
                          <button
                            type="button"
                            onClick={() => selectApproval(pinnedApproval)}
                            style={{ left: `${clampPct(pinnedApproval.anchorHour * 60)}%` }}
                            className="absolute top-1.5 z-10 -translate-x-2 inline-flex items-center gap-1.5 bg-[#FFF7ED] border border-[#C2410C] px-2 py-0.5 text-[10px] font-semibold text-[#9A3412] hover:bg-[#FFEDD5] whitespace-nowrap"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-[#C2410C]" />
                            {pinnedApproval.impactLine}
                          </button>
                        )}
                        {/* Vertical NOW line */}
                        <span
                          style={{ left: `${nowPct}%` }}
                          className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-[#C2410C]/80 z-20"
                        />
                      </div>
                    </div>

                    {/* Employee timeline rows */}
                    {rows.length === 0 ? (
                      <div className="px-4 py-4 text-[12px] text-[#78716C]">
                        No shifts published for {branch.name} today.
                      </div>
                    ) : (
                      rows.map((row) => {
                        const hasBar = row.startMinutes !== null && row.endMinutes !== null;
                        const leftPct = hasBar ? clampPct(row.startMinutes!) : 0;
                        const rightPct = hasBar ? clampPct(row.endMinutes!) : 0;
                        const widthPct = Math.max(rightPct - leftPct, hasBar ? 4 : 0);

                        const leaveLeft =
                          row.leaveOverlap?.startMinutes !== null &&
                          row.leaveOverlap?.startMinutes !== undefined
                            ? clampPct(row.leaveOverlap.startMinutes)
                            : leftPct;
                        const leaveRight =
                          row.leaveOverlap?.endMinutes !== null &&
                          row.leaveOverlap?.endMinutes !== undefined
                            ? clampPct(row.leaveOverlap.endMinutes)
                            : rightPct;
                        const leaveWidth = Math.max(leaveRight - leaveLeft, 3);

                        const linkedAp = row.linkedApprovalId
                          ? data.approvals.find((a) => a.id === row.linkedApprovalId)
                          : null;

                        return (
                          <div
                            key={row.id}
                            className="grid grid-cols-[196px_1fr] border-b last:border-b-0 border-[#ECE8DF] hover:bg-[#FCFBF8]"
                          >
                            <div className="px-4 py-3 border-r border-[#D6CFC0] min-w-0">
                              <p className="text-[13px] font-medium text-[#1C1917] truncate">
                                {row.employeeName}
                              </p>
                              <p className="text-[11px] text-[#57534E] font-mono truncate">
                                {row.shiftName}
                                {row.clockInLabel ? ` · In ${row.clockInLabel}` : ""}
                              </p>
                            </div>

                            <div className="relative h-[54px]">
                              {HOUR_TICKS.map((h) => (
                                <span
                                  key={h}
                                  style={{ left: `${clampPct(h * 60)}%` }}
                                  className="absolute inset-y-0 w-px bg-[#F0ECE2]"
                                />
                              ))}

                              {hasBar ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (linkedAp) selectApproval(linkedAp);
                                  }}
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${widthPct}%`,
                                  }}
                                  className={cn(
                                    "absolute top-2.5 h-[34px] border px-2 text-left flex items-center justify-between gap-2 overflow-hidden transition-opacity hover:opacity-90",
                                    barStyle(row),
                                    linkedAp ? "cursor-pointer" : "cursor-default",
                                  )}
                                >
                                  <span className="truncate font-mono text-[11px] font-medium tnum">
                                    {widthPct > 8
                                      ? `${row.startTimeLocal}–${row.endTimeLocal}${row.crossesMidnight ? " +1d" : ""}`
                                      : ""}
                                  </span>
                                  <span className="hidden xl:inline truncate text-[10px] opacity-85">
                                    {row.state === "WORKING"
                                      ? "Live"
                                      : row.state === "ON_LEAVE"
                                        ? "Leave"
                                        : row.state === "COMPLETE"
                                          ? "Done"
                                          : ""}
                                  </span>
                                </button>
                              ) : (
                                <span className="absolute left-3 top-4 text-[11px] text-[#78716C] italic">
                                  No scheduled window
                                </span>
                              )}

                              {/* Hatched leave overlap anchored precisely to overlapping time */}
                              {row.leaveOverlap && hasBar && (
                                <button
                                  type="button"
                                  title={row.leaveOverlap.label}
                                  onClick={() => {
                                    if (linkedAp) selectApproval(linkedAp);
                                  }}
                                  style={{
                                    left: `${leaveLeft}%`,
                                    width: `${leaveWidth}%`,
                                    backgroundImage:
                                      "repeating-linear-gradient(45deg, rgba(254,243,199,0.92), rgba(254,243,199,0.92) 4px, rgba(217,119,6,0.35) 4px, rgba(217,119,6,0.35) 6px)",
                                  }}
                                  className="absolute top-2.5 h-[34px] border border-dashed border-[#B45309] z-10 flex items-center justify-center px-1"
                                >
                                  <span className="bg-[#FEF3C7]/95 px-1.5 py-0.5 text-[10px] font-semibold text-[#78350F] border border-[#F59E0B]/40">
                                    Leave
                                  </span>
                                </button>
                              )}

                              {/* Live vertical NOW line */}
                              <span
                                style={{ left: `${nowPct}%` }}
                                className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-[#C2410C]/80 z-20"
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* MOBILE (390 px): Vertical Branch Timeline */}
          <div className="md:hidden divide-y divide-[#DDD7CB]">
            {filteredBranches.map((branch) => {
              const rows = data.staffRows.filter((r) => r.workplaceId === branch.id);
              return (
                <section key={branch.id} className="bg-white">
                  <div className="flex items-baseline justify-between bg-[#ECE8DF] px-4 py-2.5 border-b border-[#DDD7CB]">
                    <h2 className="text-[13px] font-semibold text-[#1C1917]">
                      {branch.name}
                    </h2>
                    <span className="font-mono text-[11px] text-[#57534E] tnum">
                      {branch.workingCount}/{branch.scheduledCount} live
                    </span>
                  </div>
                  {rows.length === 0 ? (
                    <p className="px-4 py-4 text-[13px] text-[#78716C]">
                      No shifts published today.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#ECE8DF]">
                      {rows.map((row) => {
                        const linkedAp = row.linkedApprovalId
                          ? data.approvals.find((a) => a.id === row.linkedApprovalId)
                          : null;
                        return (
                          <li key={row.id}>
                            <button
                              type="button"
                              onClick={() => {
                                if (linkedAp) selectApproval(linkedAp);
                              }}
                              className="w-full px-4 py-3 text-left flex items-stretch gap-3"
                            >
                              <span
                                className={cn(
                                  "w-1 shrink-0",
                                  row.state === "WORKING"
                                    ? "bg-[#14532D]"
                                    : row.state === "ON_LEAVE" || row.leaveOverlap
                                      ? "bg-[#D97706]"
                                      : row.state === "COMPLETE"
                                        ? "bg-[#A8A29E]"
                                        : "bg-[#44403C]",
                                )}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-baseline justify-between gap-2">
                                  <p className="text-[14px] font-medium text-[#1C1917] truncate">
                                    {row.employeeName}
                                  </p>
                                  <span className="font-mono text-[11px] text-[#44403C] shrink-0 tnum">
                                    {row.startTimeLocal && row.endTimeLocal
                                      ? `${row.startTimeLocal}–${row.endTimeLocal}`
                                      : "Flex"}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-[12px] text-[#57534E]">
                                  {row.shiftName}
                                  {row.state === "WORKING" && row.clockInLabel
                                    ? ` · Clocked in ${row.clockInLabel}`
                                    : ""}
                                  {row.leaveOverlap ? ` · ${row.leaveOverlap.label}` : ""}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </main>

        {/* COMPACT RIGHT DECISIONS RAIL (Inline swap into real approval detail!) */}
        <aside
          data-testid="dir-b-decisions"
          className={cn(
            "lg:w-[340px] lg:shrink-0 lg:border-l lg:border-[#D6CFC0] bg-[#FAF8F4] flex flex-col lg:static lg:inset-auto lg:z-auto lg:flex",
            mobileDecisionsOpen
              ? "fixed inset-0 z-40 overflow-y-auto"
              : "hidden",
          )}
        >
          <div className="h-[46px] shrink-0 flex items-center justify-between gap-2 border-b border-[#D6CFC0] bg-[#ECE8DF] px-4">
            {openApproval ? (
              <button
                type="button"
                onClick={() => {
                  setOpenApproval(null);
                  setMobileDecisionsOpen(false);
                }}
                className="text-[12px] font-semibold text-[#1C1917] hover:text-[#C2410C]"
              >
                ← Back to decisions
              </button>
            ) : (
              <span className="text-[12px] font-semibold text-[#1C1917] tnum">
                Decisions ({pendingCount > 0 ? `${pendingCount} waiting` : `${scopedApprovals.length} recent`})
              </span>
            )}
            <button
              type="button"
              aria-label="Close decisions panel"
              onClick={() => {
                setMobileDecisionsOpen(false);
                if (openApproval) setOpenApproval(null);
              }}
              className="lg:hidden p-1 text-[#44403C]"
            >
              <IconX size={16} />
            </button>
          </div>

          {openApproval ? (
            <div className="flex-1 p-4 space-y-4 text-[13px] overflow-y-auto">
              <div>
                <p className="font-mono text-[11px] text-[#C2410C]">
                  {openApproval.workplaceName}
                  {openApproval.anchorTimeLabel ? ` · ${openApproval.anchorTimeLabel}` : ""}
                </p>
                <h2 className="mt-1 text-[16px] font-semibold text-[#1C1917]">
                  {openApproval.employeeName}
                </h2>
                <p className="text-[13px] text-[#44403C]">{openApproval.title}</p>
              </div>

              <div className="border-y border-[#DDD7CB] py-3 space-y-1.5 text-[12px] tnum">
                <div className="flex justify-between">
                  <span className="text-[#57534E]">Status</span>
                  <strong className="text-[#1C1917]">{openApproval.status}</strong>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#57534E]">Impact</span>
                  <strong
                    className={cn(
                      "text-right",
                      openApproval.isShortStaffed ? "text-[#B91C1C]" : "text-[#1C1917]",
                    )}
                  >
                    {openApproval.impactLine}
                  </strong>
                </div>
                {openApproval.balanceLabel && (
                  <div className="flex justify-between">
                    <span className="text-[#57534E]">Balance</span>
                    <strong className="text-[#1C1917]">
                      {openApproval.balanceLabel}
                    </strong>
                  </div>
                )}
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#57534E]">
                  Reason
                </p>
                <p className="mt-1 text-[13px] text-[#1C1917]">
                  {openApproval.reason || "No note provided."}
                </p>
              </div>

              {openApproval.availableStaffNames.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#57534E]">
                    Available team
                  </p>
                  <p className="mt-1 text-[12px] text-[#44403C]">
                    {openApproval.availableStaffNames.join(", ")}
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="dir-b-note"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-[#57534E]"
                >
                  Decision note
                </label>
                <textarea
                  id="dir-b-note"
                  rows={2}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Optional note…"
                  className="mt-1 w-full rounded-[4px] border border-[#CBC4B4] bg-white px-2.5 py-2 text-[13px] focus:border-[#C2410C] focus:outline-none"
                />
              </div>

              {feedback && (
                <p
                  role={feedback.tone === "err" ? "alert" : "status"}
                  className={cn(
                    "text-[12px] font-semibold",
                    feedback.tone === "ok" ? "text-[#14532D]" : "text-[#B91C1C]",
                  )}
                >
                  {feedback.msg}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {openApproval.isPending ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void submitDecision(openApproval, "APPROVE")}
                      className="flex-1 h-[38px] rounded-[4px] bg-[#14532D] px-3 text-[12px] font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void submitDecision(openApproval, "REJECT")}
                      className="h-[38px] rounded-[4px] border border-[#B91C1C] bg-white px-3 text-[12px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </>
                ) : openApproval.kind === "leave" &&
                  openApproval.status === "Approved" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submitDecision(openApproval, "APPROVE_CANCEL")}
                    className="h-[38px] rounded-[4px] border border-[#B91C1C] bg-white px-3 text-[12px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    Cancel &amp; restore balance
                  </button>
                ) : null}
              </div>
            </div>
          ) : scopedApprovals.length === 0 ? (
            <p className="p-5 text-[13px] text-[#78716C]">
              All caught up for the selected branch.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E0D5] overflow-y-auto">
              {scopedApprovals.slice(0, 8).map((ap) => (
                <li key={ap.id}>
                  <button
                    type="button"
                    data-testid={`dir-b-approval-${ap.recordId}`}
                    onClick={() => selectApproval(ap)}
                    className={cn(
                      "w-full px-4 py-3.5 text-left hover:bg-white transition-colors",
                      ap.isPending || ap.isShortStaffed
                        ? "border-l-2 border-l-[#C2410C]"
                        : "border-l-2 border-l-transparent",
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] text-[#57534E] tnum">
                      <span className="truncate">{ap.workplaceName}</span>
                      <span className="shrink-0">{ap.anchorTimeLabel ?? ap.dateLabel}</span>
                    </div>
                    <p className="mt-1 text-[13px] font-semibold text-[#1C1917] leading-snug">
                      {ap.title}
                    </p>
                    <p
                      className={cn(
                        "mt-0.5 text-[12px]",
                        ap.isShortStaffed ? "font-semibold text-[#B91C1C]" : "text-[#57534E]",
                      )}
                    >
                      {ap.impactLine}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
