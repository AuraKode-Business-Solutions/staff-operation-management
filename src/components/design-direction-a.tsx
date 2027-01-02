"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type {
  OverviewApproval,
  OverviewBranch,
  OverviewStaffRow,
  OwnerOverviewData,
} from "@/modules/dashboard/load-owner-overview";
import { cn } from "@/lib/utils";
import {
  IconArrowRight,
  IconCalendar,
  IconClock,
  IconHelp,
  IconInbox,
  IconMapPin,
  IconSettings,
  IconSun,
  IconUsers,
  IconX,
} from "@/components/icons";

type Selection =
  | { kind: "branch"; branch: OverviewBranch }
  | { kind: "approval"; approval: OverviewApproval }
  | { kind: "staff"; row: OverviewStaffRow }
  | null;

const STATE_LABEL: Record<OverviewStaffRow["state"], string> = {
  WORKING: "Working",
  ON_BREAK: "On break",
  SCHEDULED: "Scheduled",
  ON_LEAVE: "On leave",
  COMPLETE: "Complete",
  OFF: "Day off",
};

const STATE_DOT: Record<OverviewStaffRow["state"], string> = {
  WORKING: "bg-[#15803D]",
  ON_BREAK: "bg-[#B45309]",
  SCHEDULED: "bg-[#1D4ED8]",
  ON_LEAVE: "bg-[#52525B]",
  COMPLETE: "bg-[#A1A1AA]",
  OFF: "bg-[#D4D4D8]",
};

export function DesignDirectionA({
  data,
  userDisplayName,
}: {
  data: OwnerOverviewData;
  userDisplayName: string;
}) {
  const router = useRouter();
  const [branchFilter, setBranchFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<Selection>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string } | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelection(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filteredBranches = useMemo(
    () =>
      data.branches.filter(
        (b) => branchFilter === "ALL" || b.id === branchFilter,
      ),
    [data.branches, branchFilter],
  );

  const q = search.trim().toLowerCase();

  const filteredStaff = useMemo(
    () =>
      data.staffRows.filter((r) => {
        if (branchFilter !== "ALL" && r.workplaceId !== branchFilter) return false;
        if (!q) return true;
        return (
          r.employeeName.toLowerCase().includes(q) ||
          r.employeeCode.toLowerCase().includes(q) ||
          r.shiftName.toLowerCase().includes(q) ||
          r.workplaceName.toLowerCase().includes(q)
        );
      }),
    [data.staffRows, branchFilter, q],
  );

  const scopedApprovals = useMemo(
    () =>
      data.approvals.filter(
        (a) => branchFilter === "ALL" || a.workplaceId === branchFilter,
      ),
    [data.approvals, branchFilter],
  );

  const pendingCount = scopedApprovals.filter((a) => a.isPending).length;

  function openApproval(ap: OverviewApproval) {
    setSelection({ kind: "approval", approval: ap });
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
              decisionNote: decisionNote.trim() || "Reviewed from workspace",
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
              ? "Leave cancelled and balance restored once."
              : "Declined.",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const navLinks = [
    { href: "/home", label: "Overview", active: true, Icon: IconClock },
    { href: "/rosters", label: "Roster", active: false, Icon: IconCalendar },
    { href: "/employees", label: "Staff", active: false, Icon: IconUsers },
    { href: "/leave", label: "Leave", active: false, Icon: IconSun },
    { href: "/attendance/review", label: "Reviews", active: false, Icon: IconInbox },
    { href: "/workplaces", label: "Locations", active: false, Icon: IconMapPin },
    { href: "/settings", label: "Settings", active: false, Icon: IconSettings },
    { href: "/help", label: "How to use", active: false, Icon: IconHelp },
  ];

  const activeApprovalId =
    selection?.kind === "approval" ? selection.approval.id : null;
  const activeBranchId =
    selection?.kind === "branch" ? selection.branch.id : null;
  const activeStaffId = selection?.kind === "staff" ? selection.row.id : null;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-white text-[#111111]">
      {/* Compact neutral rail — flat, architectural, zero shadows or glass */}
      <aside className="hidden lg:flex lg:w-[196px] lg:shrink-0 lg:flex-col border-r border-[#E4E4E7] bg-[#F7F7F5] sticky top-0 h-screen">
        <div className="h-[52px] px-4 flex items-center gap-2 border-b border-[#E4E4E7]">
          <span className="h-5 w-5 rounded-[3px] bg-[#1D4ED8] text-white text-[10px] font-bold flex items-center justify-center">
            S
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#111111] truncate">
            Staff Ops
          </span>
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 px-2 py-3 space-y-0.5">
          {navLinks.map(({ href, label, active, Icon }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                "relative flex items-center gap-2.5 px-2.5 py-1.5 rounded-[4px] text-[13px] transition-colors",
                active
                  ? "bg-[#ECECE8] font-semibold text-[#111111]"
                  : "font-medium text-[#52525B] hover:bg-[#EFEFEC] hover:text-[#111111]",
              )}
            >
              {active && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-[#1D4ED8]" />
              )}
              <Icon
                size={15}
                className={active ? "text-[#1D4ED8]" : "text-[#71717A]"}
              />
              {label}
            </Link>
          ))}
        </nav>

        <div className="px-4 py-3 border-t border-[#E4E4E7] text-[12px] text-[#52525B]">
          <p className="font-medium text-[#111111] truncate">{userDisplayName}</p>
          <p className="text-[11px] text-[#71717A] truncate">{data.timezone}</p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Flat single-line Business & Date Toolbar */}
        <header className="sticky top-0 z-20 min-h-[52px] flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] bg-white px-4 lg:px-5 py-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenu((v) => !v)}
              className="lg:hidden rounded-[4px] border border-[#D4D4D8] px-2 py-1 text-xs font-medium text-[#111111]"
            >
              Menu
            </button>
            <h1 className="text-[14px] font-semibold tracking-[-0.01em] text-[#111111] truncate">
              {data.organizationName}
            </h1>
            <span className="text-[#D4D4D8]" aria-hidden="true">
              /
            </span>
            <span className="text-[13px] text-[#52525B] tnum whitespace-nowrap">
              {data.dateShort}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Branch tabs */}
            <div
              role="group"
              aria-label="Filter by branch"
              className="hidden sm:inline-flex items-center border-b-0 rounded-[4px] border border-[#E4E4E7] bg-[#F7F7F5] p-0.5 text-[12px]"
            >
              <button
                type="button"
                aria-pressed={branchFilter === "ALL"}
                onClick={() => setBranchFilter("ALL")}
                className={cn(
                  "rounded-[3px] px-2.5 py-1 font-medium transition-colors",
                  branchFilter === "ALL"
                    ? "bg-white text-[#111111] border border-[#E4E4E7]"
                    : "text-[#52525B] hover:text-[#111111]",
                )}
              >
                All branches
              </button>
              {data.branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={branchFilter === b.id}
                  onClick={() => setBranchFilter(b.id)}
                  className={cn(
                    "rounded-[3px] px-2.5 py-1 font-medium transition-colors whitespace-nowrap",
                    branchFilter === b.id
                      ? "bg-white text-[#1D4ED8] border border-[#E4E4E7]"
                      : "text-[#52525B] hover:text-[#111111]",
                  )}
                >
                  {b.name}
                </button>
              ))}
            </div>

            <input
              type="search"
              aria-label="Find staff or shift"
              placeholder="Filter staff…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-[32px] w-[140px] sm:w-[170px] rounded-[4px] border border-[#D4D4D8] bg-white px-2.5 text-[12px] text-[#111111] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:outline-none"
            />

            <Link
              href="/rosters"
              className="inline-flex h-[32px] items-center rounded-[4px] bg-[#1D4ED8] px-3 text-[12px] font-medium text-white hover:bg-[#1E40AF] whitespace-nowrap"
            >
              Open roster
            </Link>
          </div>
        </header>

        {mobileMenu && (
          <nav className="lg:hidden grid grid-cols-2 gap-1 border-b border-[#E4E4E7] bg-[#F7F7F5] px-4 py-2 text-xs">
            {navLinks.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileMenu(false)}
                className="rounded-[4px] px-2 py-1.5 font-medium text-[#3F3F46] hover:bg-[#ECECE8]"
              >
                {label}
              </Link>
            ))}
          </nav>
        )}

        {/* Mobile branch select */}
        <div className="sm:hidden flex items-center gap-2 border-b border-[#E4E4E7] bg-[#FAFAFA] px-4 py-2">
          <select
            aria-label="Branch filter"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="h-[34px] flex-1 rounded-[4px] border border-[#D4D4D8] bg-white px-2 text-xs font-medium text-[#111111]"
          >
            <option value="ALL">All branches ({data.branches.length})</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        {/* Workspace Split: Wide Structured Staffing Table + Docked Side Inspector */}
        <div className="flex-1 flex flex-col lg:flex-row min-w-0">
          {/* Primary Wide Table Surface */}
          <main className="flex-1 min-w-0">
            {/* Compact status summary strip — plain text, NO cards */}
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-[#E4E4E7] bg-[#FAFAFA] px-4 lg:px-5 py-2.5 text-[12px] text-[#3F3F46] tnum">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <span>
                  <strong className="font-semibold text-[#111111]">
                    {filteredStaff.filter((r) => r.state !== "OFF").length}
                  </strong>{" "}
                  scheduled
                </span>
                <span>
                  <strong className="font-semibold text-[#15803D]">
                    {filteredStaff.filter((r) => r.state === "WORKING").length}
                  </strong>{" "}
                  working
                </span>
                <span>
                  <strong className="font-semibold text-[#111111]">
                    {filteredStaff.filter((r) => r.state === "ON_LEAVE" || r.leaveOverlap).length}
                  </strong>{" "}
                  on leave
                </span>
                <span className={pendingCount > 0 ? "text-[#92400E]" : ""}>
                  <strong className="font-semibold">{pendingCount}</strong> waiting review
                </span>
              </div>
              <span className="text-[#71717A] hidden sm:inline">
                Select any branch, person, or request to inspect details
              </span>
            </div>

            {/* Desktop Wide Staffing Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead className="border-b border-[#E4E4E7] bg-white text-[11px] font-semibold uppercase tracking-[0.04em] text-[#71717A]">
                  <tr>
                    <th className="py-2.5 pl-5 pr-3 text-left w-[26%]">Person</th>
                    <th className="py-2.5 px-3 text-left w-[15%]">Shift</th>
                    <th className="py-2.5 px-3 text-left w-[14%]">Hours</th>
                    <th className="py-2.5 px-3 text-left w-[13%]">Status</th>
                    <th className="py-2.5 px-3 text-left w-[10%]">Clocked</th>
                    <th className="py-2.5 pl-3 pr-5 text-left w-[22%]">Leave / Exceptions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBranches.map((branch) => {
                    const rows = filteredStaff.filter(
                      (r) => r.workplaceId === branch.id,
                    );
                    const isBranchSelected = activeBranchId === branch.id;
                    return (
                      <BranchTableGroup
                        key={branch.id}
                        branch={branch}
                        rows={rows}
                        isBranchSelected={isBranchSelected}
                        activeStaffId={activeStaffId}
                        onSelectBranch={() => {
                          setSelection({ kind: "branch", branch });
                          setFeedback(null);
                        }}
                        onSelectRow={(row) => {
                          if (row.linkedApprovalId) {
                            const ap = data.approvals.find(
                              (a) => a.id === row.linkedApprovalId,
                            );
                            if (ap) {
                              openApproval(ap);
                              return;
                            }
                          }
                          setSelection({ kind: "staff", row });
                          setFeedback(null);
                        }}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Hairline Grouped List (390 px) */}
            <div className="md:hidden divide-y divide-[#E4E4E7]">
              {filteredBranches.map((branch) => {
                const rows = filteredStaff.filter(
                  (r) => r.workplaceId === branch.id,
                );
                return (
                  <section key={branch.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelection({ kind: "branch", branch });
                        setFeedback(null);
                      }}
                      className="w-full flex items-baseline justify-between gap-2 bg-[#F7F7F5] px-4 py-2.5 text-left border-b border-[#E4E4E7]"
                    >
                      <span className="text-[12px] font-semibold text-[#111111]">
                        {branch.name}
                      </span>
                      <span className="text-[12px] text-[#52525B] tnum">
                        {branch.workingCount}/{branch.scheduledCount} live
                      </span>
                    </button>
                    {rows.length === 0 ? (
                      <p className="px-4 py-4 text-[13px] text-[#71717A]">
                        No published shifts for this branch today.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#F4F4F5]">
                        {rows.map((r) => (
                          <li key={r.id}>
                            <button
                              type="button"
                              onClick={() => {
                                if (r.linkedApprovalId) {
                                  const ap = data.approvals.find(
                                    (a) => a.id === r.linkedApprovalId,
                                  );
                                  if (ap) {
                                    openApproval(ap);
                                    return;
                                  }
                                }
                                setSelection({ kind: "staff", row: r });
                                setFeedback(null);
                              }}
                              className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 active:bg-[#F4F4F5]"
                            >
                              <div className="min-w-0">
                                <p className="text-[14px] font-medium text-[#111111] truncate">
                                  {r.employeeName}
                                </p>
                                <p className="text-[12px] text-[#52525B] tnum">
                                  {r.shiftName}
                                  {r.startTimeLocal && r.endTimeLocal
                                    ? ` · ${r.startTimeLocal}–${r.endTimeLocal}`
                                    : ""}
                                </p>
                              </div>
                              <div className="shrink-0 text-right">
                                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#27272A]">
                                  <span className={cn("h-1.5 w-1.5 rounded-full", STATE_DOT[r.state])} />
                                  {STATE_LABEL[r.state]}
                                </span>
                                {r.exceptionCount > 0 && (
                                  <p className="text-[11px] font-medium text-[#92400E]">
                                    Needs review
                                  </p>
                                )}
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>

            {/* Bottom Section: Requests Table (plain hairline ledger, zero cards) */}
            <section className="border-t border-[#E4E4E7]">
              <div className="flex items-center justify-between gap-2 bg-[#F7F7F5] px-4 lg:px-5 py-2.5 border-b border-[#E4E4E7]">
                <h2 className="text-[12px] font-semibold text-[#111111]">
                  Requests &amp; recent decisions
                </h2>
                <Link
                  href="/leave"
                  className="text-[12px] font-medium text-[#1D4ED8] hover:underline"
                >
                  Open full inbox
                </Link>
              </div>
              {scopedApprovals.length === 0 ? (
                <p className="px-5 py-6 text-[13px] text-[#71717A]">
                  No requests recorded for the selected branch.
                </p>
              ) : (
                <ul className="divide-y divide-[#F4F4F5]">
                  {scopedApprovals.slice(0, 6).map((ap) => {
                    const selected = activeApprovalId === ap.id;
                    return (
                      <li key={ap.id}>
                        <button
                          type="button"
                          data-testid={`dir-a-approval-${ap.recordId}`}
                          onClick={() => openApproval(ap)}
                          className={cn(
                            "w-full px-4 lg:px-5 py-3 text-left flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 transition-colors border-l-2",
                            selected
                              ? "bg-[#EFF6FF] border-l-[#1D4ED8]"
                              : "border-l-transparent hover:bg-[#FAFAFA]",
                          )}
                        >
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#111111] truncate">
                              {ap.title}
                            </p>
                            <p className="text-[12px] text-[#52525B] truncate">
                              {ap.workplaceName} · {ap.dateLabel} · {ap.impactLine}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "text-[12px] font-medium shrink-0",
                              ap.isPending
                                ? "text-[#92400E]"
                                : ap.isShortStaffed
                                  ? "text-[#B91C1C]"
                                  : "text-[#52525B]",
                            )}
                          >
                            {ap.status}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </main>

          {/* Docked Right Inspector Side Panel (splits workspace cleanly on desktop; sheet on mobile) */}
          {selection && (
            <aside
              data-testid="dir-a-inspector"
              className="fixed inset-0 z-40 bg-white lg:static lg:inset-auto lg:z-auto lg:w-[360px] lg:shrink-0 lg:border-l lg:border-[#E4E4E7] flex flex-col overflow-y-auto"
            >
              <div className="h-[52px] shrink-0 flex items-center justify-between gap-2 border-b border-[#E4E4E7] px-4 bg-[#FAFAFA]">
                <button
                  type="button"
                  onClick={() => setSelection(null)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1D4ED8] lg:text-[#52525B] lg:hover:text-[#111111]"
                >
                  <span className="lg:hidden">← Back to workspace</span>
                  <span className="hidden lg:inline">
                    {selection.kind === "branch"
                      ? "Branch detail"
                      : selection.kind === "approval"
                        ? selection.approval.kind === "leave"
                          ? "Leave request"
                          : "Attendance review"
                        : "Shift detail"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Close detail panel"
                  onClick={() => setSelection(null)}
                  className="p-1 text-[#71717A] hover:text-[#111111]"
                >
                  <IconX size={16} />
                </button>
              </div>

              <div className="flex-1 p-5 space-y-5 text-[13px]">
                {selection.kind === "branch" && (
                  <>
                    <div>
                      <h3 className="text-[16px] font-semibold text-[#111111]">
                        {selection.branch.name}
                      </h3>
                      <p className="mt-0.5 text-[12px] text-[#71717A] font-mono">
                        {selection.branch.code} · {selection.branch.timezone} ·{" "}
                        {selection.branch.geofenceRadiusMeters} m
                      </p>
                    </div>
                    <dl className="divide-y divide-[#F4F4F5] border-y border-[#E4E4E7] tnum">
                      {[
                        ["Scheduled today", selection.branch.scheduledCount],
                        ["Currently working", selection.branch.workingCount],
                        ["On break", selection.branch.onBreakCount],
                        ["On leave", selection.branch.onLeaveCount],
                        ["Waiting review", selection.branch.waitingCount],
                      ].map(([k, v]) => (
                        <div key={String(k)} className="flex justify-between py-2.5">
                          <dt className="text-[#52525B]">{k}</dt>
                          <dd className="font-semibold text-[#111111]">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex gap-2">
                      <Link
                        href="/rosters"
                        className="inline-flex h-[34px] items-center gap-1 rounded-[4px] bg-[#1D4ED8] px-3 text-[12px] font-medium text-white"
                      >
                        Edit roster
                        <IconArrowRight size={13} />
                      </Link>
                      <Link
                        href="/workplaces"
                        className="inline-flex h-[34px] items-center rounded-[4px] border border-[#D4D4D8] px-3 text-[12px] font-medium text-[#111111]"
                      >
                        Settings
                      </Link>
                    </div>
                  </>
                )}

                {selection.kind === "staff" && (
                  <>
                    <div>
                      <h3 className="text-[16px] font-semibold text-[#111111]">
                        {selection.row.employeeName}
                      </h3>
                      <p className="text-[12px] text-[#71717A] font-mono">
                        {selection.row.employeeCode} · {selection.row.workplaceName}
                      </p>
                    </div>
                    <dl className="divide-y divide-[#F4F4F5] border-y border-[#E4E4E7] tnum">
                      <div className="flex justify-between py-2.5">
                        <dt className="text-[#52525B]">Shift</dt>
                        <dd className="font-medium text-[#111111]">
                          {selection.row.shiftName}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2.5">
                        <dt className="text-[#52525B]">Hours</dt>
                        <dd className="font-medium text-[#111111]">
                          {selection.row.startTimeLocal && selection.row.endTimeLocal
                            ? `${selection.row.startTimeLocal}–${selection.row.endTimeLocal}`
                            : "—"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2.5">
                        <dt className="text-[#52525B]">Status</dt>
                        <dd className="inline-flex items-center gap-1.5 font-medium text-[#111111]">
                          <span className={cn("h-1.5 w-1.5 rounded-full", STATE_DOT[selection.row.state])} />
                          {STATE_LABEL[selection.row.state]}
                        </dd>
                      </div>
                      {selection.row.clockInLabel && (
                        <div className="flex justify-between py-2.5">
                          <dt className="text-[#52525B]">Clocked in</dt>
                          <dd className="font-medium text-[#111111]">
                            {selection.row.clockInLabel}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <Link
                      href={`/employees/${selection.row.employeeId}`}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1D4ED8] hover:underline"
                    >
                      Open staff profile
                      <IconArrowRight size={12} />
                    </Link>
                  </>
                )}

                {selection.kind === "approval" && (() => {
                  const ap = selection.approval;
                  return (
                    <>
                      <div className="space-y-1">
                        <h3 className="text-[16px] font-semibold text-[#111111]">
                          {ap.employeeName}
                        </h3>
                        <p className="text-[13px] font-medium text-[#27272A]">
                          {ap.title}
                        </p>
                        <p className="text-[12px] text-[#71717A] tnum">
                          {ap.workplaceName} · {ap.dateLabel}
                          {ap.anchorTimeLabel ? ` · ${ap.anchorTimeLabel}` : ""}
                        </p>
                      </div>

                      <dl className="divide-y divide-[#F4F4F5] border-y border-[#E4E4E7] tnum">
                        <div className="flex justify-between py-2.5">
                          <dt className="text-[#52525B]">Status</dt>
                          <dd className="font-semibold text-[#111111]">{ap.status}</dd>
                        </div>
                        <div className="flex justify-between gap-4 py-2.5">
                          <dt className="text-[#52525B]">Coverage</dt>
                          <dd
                            className={cn(
                              "text-right font-medium",
                              ap.isShortStaffed ? "text-[#B91C1C]" : "text-[#111111]",
                            )}
                          >
                            {ap.impactLine}
                          </dd>
                        </div>
                        {ap.balanceLabel && (
                          <div className="flex justify-between py-2.5">
                            <dt className="text-[#52525B]">Balance</dt>
                            <dd className="font-medium text-[#111111]">
                              {ap.balanceLabel}
                              {ap.usesLabel ? (
                                <span className="ml-1.5 text-[11px] font-normal text-[#71717A]">
                                  ({ap.usesLabel})
                                </span>
                              ) : null}
                            </dd>
                          </div>
                        )}
                      </dl>

                      <div>
                        <p className="text-[12px] font-medium text-[#52525B]">Note</p>
                        <p className="mt-1 text-[13px] text-[#111111]">
                          {ap.reason || "No note provided."}
                        </p>
                      </div>

                      {ap.availableStaffNames.length > 0 && (
                        <div>
                          <p className="text-[12px] font-medium text-[#52525B]">
                            Available team on {ap.dateIso}
                          </p>
                          <p className="mt-1 text-[13px] text-[#111111]">
                            {ap.availableStaffNames.join(", ")}
                          </p>
                        </div>
                      )}

                      {ap.punchSummary && (
                        <div>
                          <p className="text-[12px] font-medium text-[#52525B]">
                            Original punch
                          </p>
                          <p className="mt-1 text-[12px] text-[#27272A] tnum">
                            {ap.punchSummary}
                          </p>
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="dir-a-note"
                          className="block text-[12px] font-medium text-[#52525B]"
                        >
                          Decision note
                        </label>
                        <textarea
                          id="dir-a-note"
                          rows={2}
                          value={decisionNote}
                          onChange={(e) => setDecisionNote(e.target.value)}
                          placeholder="Add context for your decision…"
                          className="mt-1 w-full rounded-[4px] border border-[#D4D4D8] px-2.5 py-2 text-[13px] focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>

                      {feedback && (
                        <p
                          role={feedback.tone === "err" ? "alert" : "status"}
                          className={cn(
                            "text-[12px] font-medium",
                            feedback.tone === "ok" ? "text-[#15803D]" : "text-[#B91C1C]",
                          )}
                        >
                          {feedback.msg}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {ap.isPending ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void submitDecision(ap, "APPROVE")}
                              className="h-[36px] flex-1 rounded-[4px] bg-[#1D4ED8] px-3 text-[12px] font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void submitDecision(ap, "REJECT")}
                              className="h-[36px] rounded-[4px] border border-[#D4D4D8] px-3 text-[12px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                            >
                              Decline
                            </button>
                          </>
                        ) : ap.kind === "leave" && ap.status === "Approved" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void submitDecision(ap, "APPROVE_CANCEL")}
                            className="h-[36px] rounded-[4px] border border-[#FCA5A5] px-3 text-[12px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                          >
                            Cancel &amp; restore balance
                          </button>
                        ) : null}
                      </div>
                    </>
                  );
                })()}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

function BranchTableGroup({
  branch,
  rows,
  isBranchSelected,
  activeStaffId,
  onSelectBranch,
  onSelectRow,
}: {
  branch: OverviewBranch;
  rows: OverviewStaffRow[];
  isBranchSelected: boolean;
  activeStaffId: string | null;
  onSelectBranch: () => void;
  onSelectRow: (row: OverviewStaffRow) => void;
}) {
  return (
    <>
      <tr
        onClick={onSelectBranch}
        className={cn(
          "cursor-pointer border-y border-[#E4E4E7] transition-colors",
          isBranchSelected
            ? "bg-[#EFF6FF]"
            : "bg-[#F7F7F5] hover:bg-[#EFEFEC]",
        )}
      >
        <td colSpan={6} className="py-2 pl-5 pr-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] font-semibold text-[#111111]">
              {branch.name}
              <span className="ml-2 font-mono text-[11px] font-normal text-[#71717A]">
                {branch.code}
              </span>
            </span>
            <span className="text-[12px] text-[#52525B] tnum">
              {branch.scheduledCount} scheduled · {branch.workingCount} working ·{" "}
              {branch.onLeaveCount} leave
              {branch.waitingCount > 0 ? (
                <span className="ml-2 font-semibold text-[#92400E]">
                  · {branch.waitingCount} waiting
                </span>
              ) : null}
            </span>
          </div>
        </td>
      </tr>

      {rows.length === 0 ? (
        <tr className="border-b border-[#F4F4F5]">
          <td colSpan={6} className="py-4 pl-5 pr-5 text-[13px] text-[#71717A]">
            No shifts published for {branch.name} today.
          </td>
        </tr>
      ) : (
        rows.map((r) => {
          const isSelected = activeStaffId === r.id;
          return (
            <tr
              key={r.id}
              onClick={() => onSelectRow(r)}
              className={cn(
                "cursor-pointer border-b border-[#F4F4F5] transition-colors",
                isSelected ? "bg-[#EFF6FF]" : "bg-white hover:bg-[#FAFAFA]",
              )}
            >
              <td
                className={cn(
                  "py-3 pl-5 pr-3 border-l-2",
                  isSelected ? "border-l-[#1D4ED8]" : "border-l-transparent",
                )}
              >
                <span className="font-medium text-[#111111]">{r.employeeName}</span>
                <span className="ml-2 font-mono text-[11px] text-[#71717A]">
                  {r.employeeCode}
                </span>
              </td>
              <td className="py-3 px-3 text-[#27272A]">{r.shiftName}</td>
              <td className="py-3 px-3 text-[#27272A] tnum whitespace-nowrap">
                {r.startTimeLocal && r.endTimeLocal
                  ? `${r.startTimeLocal}–${r.endTimeLocal}${r.crossesMidnight ? " +1d" : ""}`
                  : "—"}
              </td>
              <td className="py-3 px-3 whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#27272A]">
                  <span
                    className={cn("h-1.5 w-1.5 rounded-full", STATE_DOT[r.state])}
                  />
                  {STATE_LABEL[r.state]}
                </span>
              </td>
              <td className="py-3 px-3 text-[#52525B] tnum whitespace-nowrap">
                {r.clockInLabel ?? "—"}
              </td>
              <td className="py-3 pl-3 pr-5 text-[12px]">
                {r.exceptionLabel ? (
                  <span className="font-medium text-[#B91C1C]">
                    {r.exceptionLabel}
                  </span>
                ) : r.leaveOverlap ? (
                  <span className="text-[#92400E]">{r.leaveOverlap.label}</span>
                ) : (
                  <span className="text-[#A1A1AA]">—</span>
                )}
              </td>
            </tr>
          );
        })
      )}
    </>
  );
}
