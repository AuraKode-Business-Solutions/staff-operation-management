"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { addDaysIso, formatShortDate, getNextMondayIso } from "@/modules/rosters/time";
import type { CoverageCell, RosterConflict } from "@/modules/rosters/conflicts";

type ShiftType = "FIXED" | "FLEXIBLE" | "ROTATING" | "SPLIT" | "OVERNIGHT";

interface BranchOpt {
  id: string;
  code: string;
  name: string;
  timezone: string;
}

interface EmployeeOpt {
  id: string;
  employeeCode: string;
  fullName: string;
  primaryWorkplaceId: string;
}

interface PolicyOpt {
  id: string;
  name: string;
  version: number;
  status: string;
}

interface ShiftTemplateItem {
  id: string;
  code: string;
  name: string;
  shiftType: ShiftType;
  workplaceId: string | null;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  minimumHeadcount: number;
  breakMinutes: number;
  color: string;
  policyVersion?: { id: string; name: string; version: number } | null;
}

interface HolidayItem {
  id: string;
  workplaceId: string | null;
  holidayDate: string;
  name: string;
  workplace?: { id: string; name: string } | null;
}

interface RosterListItem {
  id: string;
  workplaceId: string;
  name: string;
  startDate: string;
  endDate: string;
  timezone: string;
  status: "DRAFT" | "PUBLISHED";
  currentRevision: number;
  hasUnpublishedChanges: boolean;
  workplace: BranchOpt;
  _count: { assignments: number; revisions: number };
}

interface AssignmentItem {
  id: string;
  employeeId: string;
  workDate: string;
  kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
  shiftTemplateId: string | null;
  shiftName: string | null;
  shiftType: ShiftType | null;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  crossesMidnight: boolean;
  timezone: string;
  employee: { id: string; employeeCode: string; fullName: string };
  policyVersion?: { id: string; name: string; version: number } | null;
}

interface RevisionItem {
  id: string;
  revisionNumber: number;
  sourceAction: string;
  publishedAt: string;
  notes: string | null;
  publishedBy: { displayName: string };
  _count: { assignments: number };
}

interface SwapItem {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reason: string;
  decisionNote: string | null;
  workplace: { name: string };
  requesterEmployee: { fullName: string };
  targetEmployee: { fullName: string };
  requesterAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
    crossesMidnight: boolean;
  };
  targetAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
    crossesMidnight: boolean;
  };
  reviewedBy?: { displayName: string } | null;
}

const SHIFT_TYPE_LABELS: Record<ShiftType, string> = {
  FIXED: "Regular (Fixed)",
  FLEXIBLE: "Flexible",
  ROTATING: "Rotating",
  SPLIT: "Split shift",
  OVERNIGHT: "Overnight",
};

const COLOR_BADGE: Record<string, string> = {
  teal: "bg-[var(--surface)] text-[var(--color-teal-ink)] border-[var(--border)] border-l-[3px] border-l-[var(--accent)]",
  blue: "bg-[var(--surface)] text-[var(--info-text)] border-[var(--border)] border-l-[3px] border-l-[var(--color-info-dot)]",
  amber: "bg-[var(--surface)] text-[var(--warn-text)] border-[var(--border)] border-l-[3px] border-l-[var(--color-warn-dot)]",
  violet: "bg-[var(--surface)] text-[#3C2A6E] border-[var(--border)] border-l-[3px] border-l-[#5E489C]",
  rose: "bg-[var(--surface)] text-[var(--err-text)] border-[var(--border)] border-l-[3px] border-l-[var(--color-err-dot)]",
  slate: "bg-[var(--surface)] text-[var(--text-primary)] border-[var(--border)] border-l-[3px] border-l-[var(--border-strong)]",
};

function isoOnly(v: string | Date): string {
  return typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10);
}

export function RostersClient(props: {
  branches: BranchOpt[];
  employees: EmployeeOpt[];
  policies: PolicyOpt[];
  initialTemplates: ShiftTemplateItem[];
  initialHolidays: HolidayItem[];
  initialRosters: RosterListItem[];
  initialSwaps: SwapItem[];
  canWrite: boolean;
  canReviewSwaps: boolean;
  canCreateOrgWide: boolean;
  shiftsEnabled: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"schedule" | "shifts" | "holidays" | "swaps">(
    "schedule",
  );
  const [selectedBranchId, setSelectedBranchId] = useState(
    props.branches[0]?.id ?? "",
  );
  const [rosters, setRosters] = useState<RosterListItem[]>(props.initialRosters);
  const [selectedRosterId, setSelectedRosterId] = useState<string>(
    props.initialRosters[0]?.id ?? "",
  );
  const [templates, setTemplates] = useState<ShiftTemplateItem[]>(
    props.initialTemplates,
  );
  const [holidays, setHolidays] = useState<HolidayItem[]>(props.initialHolidays);
  const [swaps, setSwaps] = useState<SwapItem[]>(props.initialSwaps);

  // Active roster detail
  const [detailLoading, setDetailLoading] = useState(false);
  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [conflicts, setConflicts] = useState<RosterConflict[]>([]);
  const [coverage, setCoverage] = useState<CoverageCell[]>([]);
  const [revisions, setRevisions] = useState<RevisionItem[]>([]);
  const [rosterHolidays, setRosterHolidays] = useState<HolidayItem[]>([]);

  // Feedback
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // New roster form
  const nextMon = useMemo(() => getNextMondayIso(), []);
  const [showNewRoster, setShowNewRoster] = useState(
    props.initialRosters.length === 0,
  );
  const [newRosterName, setNewRosterName] = useState("");
  const [newRosterStart, setNewRosterStart] = useState(nextMon);
  const [newRosterDuration, setNewRosterDuration] = useState<"7" | "14">("7");

  // Assignment form
  const [asgnEmployeeId, setAsgnEmployeeId] = useState(
    props.employees[0]?.id ?? "",
  );
  const [asgnDate, setAsgnDate] = useState(nextMon);
  const [asgnKind, setAsgnKind] = useState<"SHIFT" | "WEEKLY_OFF">("SHIFT");
  const [asgnShiftId, setAsgnShiftId] = useState(
    props.initialTemplates[0]?.id ?? "",
  );
  const [asgnPolicyId, setAsgnPolicyId] = useState("");

  // Rotation pattern state
  const [rotationEmpIds, setRotationEmpIds] = useState<string[]>([]);
  const [rotationPattern, setRotationPattern] = useState<string>("");
  const [rotationStagger, setRotationStagger] = useState(true);

  // Shift template form
  const [tplName, setTplName] = useState("");
  const [tplCode, setTplCode] = useState("");
  const [tplType, setTplType] = useState<ShiftType>("FIXED");
  const [tplStart, setTplStart] = useState("09:00");
  const [tplEnd, setTplEnd] = useState("18:00");
  const [tplSplit2Start, setTplSplit2Start] = useState("17:00");
  const [tplSplit2End, setTplSplit2End] = useState("21:00");
  const [tplMinHeadcount, setTplMinHeadcount] = useState("1");
  const [tplBreakMinutes, setTplBreakMinutes] = useState("30");
  const [tplColor, setTplColor] = useState("teal");
  const [tplBranchId, setTplBranchId] = useState("");
  const [tplPolicyId, setTplPolicyId] = useState("");

  // Holiday form
  const [holDate, setHolDate] = useState(nextMon);
  const [holName, setHolName] = useState("");
  const [holBranchId, setHolBranchId] = useState(
    props.canCreateOrgWide ? "" : (props.branches[0]?.id ?? ""),
  );

  // Swap review notes
  const [swapNotes, setSwapNotes] = useState<Record<string, string>>({});

  const selectedRoster = rosters.find((r) => r.id === selectedRosterId) ?? null;
  const branchEmployees = useMemo(() => {
    const wpId = selectedRoster?.workplaceId ?? selectedBranchId;
    const filtered = props.employees.filter((e) => e.primaryWorkplaceId === wpId);
    return filtered.length > 0 ? filtered : props.employees;
  }, [props.employees, selectedBranchId, selectedRoster?.workplaceId]);

  const errorConflicts = conflicts.filter((c) => c.severity === "ERROR");
  const warningConflicts = conflicts.filter((c) => c.severity === "WARNING");
  const pendingSwapsCount = swaps.filter((s) => s.status === "PENDING").length;

  const loadRosterDetail = useCallback(async (rosterId: string) => {
    if (!rosterId) {
      setAssignments([]);
      setDates([]);
      setConflicts([]);
      setCoverage([]);
      setRevisions([]);
      setRosterHolidays([]);
      return;
    }
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/v1/rosters/${rosterId}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(body.error?.message ?? "Could not load roster.");
        return;
      }
      const data = (await res.json()) as {
        roster: RosterListItem & {
          assignments: AssignmentItem[];
          revisions: RevisionItem[];
        };
        dates: string[];
        holidays: HolidayItem[];
        conflicts: RosterConflict[];
        coverage: CoverageCell[];
      };
      setAssignments(
        data.roster.assignments.map((a) => ({
          ...a,
          workDate: isoOnly(a.workDate),
        })),
      );
      setDates(data.dates);
      setConflicts(data.conflicts);
      setCoverage(data.coverage);
      setRevisions(data.roster.revisions);
      setRosterHolidays(
        data.holidays.map((h) => ({ ...h, holidayDate: isoOnly(h.holidayDate) })),
      );
      setRosters((prev) =>
        prev.map((r) =>
          r.id === data.roster.id
            ? {
                ...r,
                status: data.roster.status,
                currentRevision: data.roster.currentRevision,
                hasUnpublishedChanges: data.roster.hasUnpublishedChanges,
                startDate: isoOnly(data.roster.startDate),
                endDate: isoOnly(data.roster.endDate),
              }
            : r,
        ),
      );
      if (data.dates[0]) setAsgnDate(data.dates[0]);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRosterDetail(selectedRosterId);
  }, [selectedRosterId, loadRosterDetail]);

  useEffect(() => {
    if (
      branchEmployees.length > 0 &&
      !branchEmployees.some((e) => e.id === asgnEmployeeId)
    ) {
      setAsgnEmployeeId(branchEmployees[0]!.id);
    }
  }, [branchEmployees, asgnEmployeeId]);

  async function refreshAll() {
    const [rRes, tRes, hRes, sRes] = await Promise.all([
      fetch("/api/v1/rosters", { cache: "no-store" }),
      fetch("/api/v1/shift-templates", { cache: "no-store" }),
      fetch("/api/v1/holidays", { cache: "no-store" }),
      fetch("/api/v1/swaps", { cache: "no-store" }),
    ]);
    if (rRes.ok) {
      const d = (await rRes.json()) as { rosters: RosterListItem[] };
      setRosters(
        d.rosters.map((r) => ({
          ...r,
          startDate: isoOnly(r.startDate),
          endDate: isoOnly(r.endDate),
        })),
      );
    }
    if (tRes.ok) {
      const d = (await tRes.json()) as { shiftTemplates: ShiftTemplateItem[] };
      setTemplates(d.shiftTemplates);
    }
    if (hRes.ok) {
      const d = (await hRes.json()) as { holidays: HolidayItem[] };
      setHolidays(
        d.holidays.map((h) => ({ ...h, holidayDate: isoOnly(h.holidayDate) })),
      );
    }
    if (sRes.ok) {
      const d = (await sRes.json()) as { swaps: SwapItem[] };
      setSwaps(d.swaps);
    }
    if (selectedRosterId) await loadRosterDetail(selectedRosterId);
    router.refresh();
  }

  async function handleCreateRoster(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const branch = props.branches.find((b) => b.id === selectedBranchId);
      const endDate = addDaysIso(
        newRosterStart,
        newRosterDuration === "14" ? 13 : 6,
      );
      const name =
        newRosterName.trim() ||
        `${branch?.name ?? "Branch"} — ${formatShortDate(newRosterStart)}`;

      const res = await fetch("/api/v1/rosters", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workplaceId: selectedBranchId,
          name,
          startDate: newRosterStart,
          endDate,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        roster?: RosterListItem;
        error?: { message?: string };
      };
      if (!res.ok || !body.roster) {
        setError(body.error?.message ?? "Could not create schedule.");
        return;
      }
      const created = {
        ...body.roster,
        startDate: isoOnly(body.roster.startDate),
        endDate: isoOnly(body.roster.endDate),
        _count: { assignments: 0, revisions: 0 },
      };
      setRosters((prev) => [created, ...prev]);
      setSelectedRosterId(created.id);
      setShowNewRoster(false);
      setNewRosterName("");
      setNotice(`Created draft schedule "${created.name}".`);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAssignment(e: FormEvent) {
    e.preventDefault();
    if (!selectedRosterId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/v1/rosters/${selectedRosterId}/assignments`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            employeeId: asgnEmployeeId,
            workDate: asgnDate,
            kind: asgnKind,
            shiftTemplateId: asgnKind === "SHIFT" ? asgnShiftId : null,
            policyVersionId: asgnPolicyId || null,
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not add assignment.");
        return;
      }
      setNotice(
        asgnKind === "WEEKLY_OFF"
          ? "Weekly day off saved."
          : "Shift assigned. Review conflicts before publishing.",
      );
      await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveAssignment(assignmentId: string) {
    if (!selectedRosterId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/rosters/${selectedRosterId}/assignments/${assignmentId}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(body.error?.message ?? "Could not remove assignment.");
        return;
      }
      await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyRotation(e: FormEvent) {
    e.preventDefault();
    if (!selectedRosterId || rotationEmpIds.length === 0) {
      setError("Select at least one team member to apply a rotating pattern.");
      return;
    }
    const tokens = rotationPattern
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) {
      setError("Enter a comma-separated pattern using shift codes and OFF.");
      return;
    }
    const pattern = [];
    for (const tok of tokens) {
      if (tok === "OFF") {
        pattern.push({ kind: "WEEKLY_OFF" as const });
      } else {
        const found = templates.find((t) => t.code.toUpperCase() === tok);
        if (!found) {
          setError(`Unknown shift code "${tok}". Check your Shift types tab.`);
          return;
        }
        pattern.push({ kind: "SHIFT" as const, shiftTemplateId: found.id });
      }
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/v1/rosters/${selectedRosterId}/assignments`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "rotation",
            employeeIds: rotationEmpIds,
            pattern,
            staggerByEmployee: rotationStagger,
            replaceExisting: true,
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        createdCount?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not apply rotating pattern.");
        return;
      }
      setNotice(`Applied rotating pattern (${body.createdCount ?? 0} entries created).`);
      await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishRoster() {
    if (!selectedRosterId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/rosters/${selectedRosterId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        revision?: { revisionNumber: number };
        warnings?: RosterConflict[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not publish roster.");
        return;
      }
      setNotice(
        `Published schedule version v${body.revision?.revisionNumber ?? 1}. Team members have been notified.${
          body.warnings?.length
            ? ` (${body.warnings.length} coverage/holiday warning(s) noted.)`
            : ""
        }`,
      );
      await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTemplate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const autoCode =
        tplCode.trim() ||
        tplName
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "-")
          .slice(0, 16);
      const payload: Record<string, unknown> = {
        code: autoCode,
        name: tplName.trim(),
        shiftType: tplType,
        workplaceId: tplBranchId || null,
        startTime: tplStart,
        endTime: tplEnd,
        minimumHeadcount: Number(tplMinHeadcount) || 0,
        breakMinutes: Number(tplBreakMinutes) || 0,
        color: tplColor,
        policyVersionId: tplPolicyId || null,
      };
      if (tplType === "SPLIT") {
        payload.splitSegments = [
          { startTime: tplStart, endTime: tplEnd },
          { startTime: tplSplit2Start, endTime: tplSplit2End },
        ];
      }
      const res = await fetch("/api/v1/shift-templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        shiftTemplate?: ShiftTemplateItem;
        error?: { message?: string };
      };
      if (!res.ok || !body.shiftTemplate) {
        setError(body.error?.message ?? "Could not create shift type.");
        return;
      }
      setTemplates((prev) => [...prev, body.shiftTemplate!]);
      if (!asgnShiftId) setAsgnShiftId(body.shiftTemplate.id);
      setTplName("");
      setTplCode("");
      setNotice(`Shift type "${body.shiftTemplate.name}" added.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHoliday(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/holidays", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          holidayDate: holDate,
          name: holName.trim(),
          workplaceId: holBranchId || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        holiday?: HolidayItem;
        error?: { message?: string };
      };
      if (!res.ok || !body.holiday) {
        setError(body.error?.message ?? "Could not add holiday.");
        return;
      }
      setHolidays((prev) =>
        [
          ...prev,
          { ...body.holiday!, holidayDate: isoOnly(body.holiday!.holidayDate) },
        ].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate)),
      );
      setHolName("");
      setNotice(`Holiday "${body.holiday.name}" added.`);
      if (selectedRosterId) await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteHoliday(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/holidays/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(body.error?.message ?? "Could not remove holiday.");
        return;
      }
      setHolidays((prev) => prev.filter((h) => h.id !== id));
      if (selectedRosterId) await loadRosterDetail(selectedRosterId);
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewSwap(swapId: string, decision: "APPROVE" | "REJECT") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/swaps/${swapId}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision,
          decisionNote: swapNotes[swapId] ?? "",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not review swap.");
        return;
      }
      setNotice(
        decision === "APPROVE"
          ? "Swap approved. Both employees' schedules were updated and notified."
          : "Swap declined.",
      );
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  const assignmentsByEmpDate = useMemo(() => {
    const map = new Map<string, AssignmentItem[]>();
    for (const a of assignments) {
      const k = `${a.employeeId}::${a.workDate}`;
      const list = map.get(k) ?? [];
      list.push(a);
      map.set(k, list);
    }
    return map;
  }, [assignments]);

  const holidayMap = useMemo(() => {
    const map = new Map<string, HolidayItem>();
    for (const h of rosterHolidays) {
      if (h.workplaceId) map.set(h.holidayDate, h);
      else if (!map.has(h.holidayDate)) map.set(h.holidayDate, h);
    }
    return map;
  }, [rosterHolidays]);

  const needsPublish =
    selectedRoster &&
    (selectedRoster.status === "DRAFT" || selectedRoster.hasUnpublishedChanges);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Schedule next week&apos;s team
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Choose a branch and week, assign shifts or days off, review overlaps
            and coverage, then publish to notify your team.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">
          <a
            href="/help#managers"
            className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] sm:hidden"
          >
            How to use
          </a>
          {props.canWrite && (
            <button
              type="button"
              onClick={() => setShowNewRoster((v) => !v)}
              className="whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {showNewRoster ? "Cancel" : "+ New schedule"}
            </button>
          )}
          {props.canWrite && selectedRoster && props.shiftsEnabled && (
            <button
              type="button"
              disabled={busy || errorConflicts.length > 0 || !needsPublish}
              onClick={() => void handlePublishRoster()}
              className="whitespace-nowrap rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {selectedRoster.status === "DRAFT"
                ? "Publish roster"
                : selectedRoster.hasUnpublishedChanges
                  ? `Publish update (v${selectedRoster.currentRevision + 1})`
                  : `Published (v${selectedRoster.currentRevision})`}
            </button>
          )}
        </div>
      </div>

      {!props.shiftsEnabled && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Scheduling is currently turned off in Settings. You can still view
          published schedules and past revisions, but new edits and publishes are
          paused.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-[#C7D2FE] bg-[var(--accent-soft)] px-4 py-3 text-sm text-[#1E1B4B]">
          {notice}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {(
          [
            ["schedule", "Schedule"],
            ["shifts", `Shift types (${templates.length})`],
            ["holidays", `Holidays (${holidays.length})`],
            [
              "swaps",
              `Swap requests${pendingSwapsCount > 0 ? ` (${pendingSwapsCount})` : ""}`,
            ],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              tab === id
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Create schedule panel */}
      {showNewRoster && props.canWrite && props.shiftsEnabled && (
        <form
          onSubmit={(e) => void handleCreateRoster(e)}
          className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Start a new branch schedule
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="roster-branch"
                className="block text-xs font-medium text-slate-700"
              >
                Branch
              </label>
              <select
                id="roster-branch"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {props.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.timezone})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="roster-start"
                className="block text-xs font-medium text-slate-700"
              >
                Starting date
              </label>
              <input
                id="roster-start"
                type="date"
                required
                value={newRosterStart}
                onChange={(e) => setNewRosterStart(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="roster-duration"
                className="block text-xs font-medium text-slate-700"
              >
                Length
              </label>
              <select
                id="roster-duration"
                value={newRosterDuration}
                onChange={(e) => setNewRosterDuration(e.target.value as "7" | "14")}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="7">1 week (7 days)</option>
                <option value="14">2 weeks (14 days)</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="roster-name"
                className="block text-xs font-medium text-slate-700"
              >
                Schedule label (optional)
              </label>
              <input
                id="roster-name"
                type="text"
                placeholder="e.g. Week of Jan 5"
                value={newRosterName}
                onChange={(e) => setNewRosterName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="mt-4">
            <button
              type="submit"
              disabled={busy || !selectedBranchId}
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              Create schedule
            </button>
          </div>
        </form>
      )}

      {/* TAB: Schedule */}
      {tab === "schedule" && (
        <div className="space-y-5">
          {rosters.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
              <p className="text-base font-medium text-slate-900">
                No schedules yet
              </p>
              <p className="mt-1 text-sm text-slate-600">
                First add your shift types (like Morning or Overnight), then
                create your branch&apos;s first weekly or two-week schedule above.
              </p>
            </div>
          ) : (
            <>
              {/* Roster selector & status pills */}
              <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="roster-picker"
                    className="block text-xs font-medium text-slate-500"
                  >
                    Active schedule
                  </label>
                  <select
                    id="roster-picker"
                    value={selectedRosterId}
                    onChange={(e) => setSelectedRosterId(e.target.value)}
                    className="mt-1 w-full max-w-md rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900"
                  >
                    {rosters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} — {r.workplace.name} ({isoOnly(r.startDate)} to{" "}
                        {isoOnly(r.endDate)})
                      </option>
                    ))}
                  </select>
                </div>
                {selectedRoster && (
                  <div className="flex flex-wrap gap-2 text-xs font-medium">
                    <span
                      className={`rounded-full px-2.5 py-1 ${
                        selectedRoster.status === "DRAFT"
                          ? "bg-slate-100 text-slate-700"
                          : selectedRoster.hasUnpublishedChanges
                            ? "bg-amber-100 text-amber-900"
                            : "bg-[#E0E7FF] text-[#312E81]"
                      }`}
                    >
                      {selectedRoster.status === "DRAFT"
                        ? "Draft (private)"
                        : selectedRoster.hasUnpublishedChanges
                          ? `Published v${selectedRoster.currentRevision} · Unpublished edits`
                          : `Published v${selectedRoster.currentRevision}`}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
                      TZ: {selectedRoster.timezone}
                    </span>
                    {errorConflicts.length > 0 && (
                      <span className="rounded-full bg-red-100 px-2.5 py-1 text-red-800">
                        {errorConflicts.length} overlap/error
                      </span>
                    )}
                    {warningConflicts.length > 0 && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                        {warningConflicts.length} warning
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Conflicts & Warnings Panel — errors prominent, large warning lists collapsible so the week grid stays front and center */}
              {conflicts.length > 0 && (
                <div
                  className={`rounded-[var(--radius-panel)] border px-4 py-3 ${
                    errorConflicts.length > 0
                      ? "border-[var(--color-err-border)] bg-[var(--err-bg)]"
                      : "border-[var(--color-warn-border)] bg-[var(--warn-bg)]"
                  }`}
                >
                  {errorConflicts.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[var(--err-text)]">
                        {errorConflicts.length} must-fix issue
                        {errorConflicts.length === 1 ? "" : "s"} before publishing
                      </p>
                      <ul className="space-y-1 text-xs text-[var(--err-text)]">
                        {errorConflicts.map((c, idx) => (
                          <li key={`${c.code}-err-${idx}`} className="font-medium">
                            • {c.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {warningConflicts.length > 0 &&
                    (warningConflicts.length > 3 ? (
                      <details className={errorConflicts.length > 0 ? "mt-2 pt-2 border-t border-[var(--color-warn-border)]" : ""}>
                        <summary className="cursor-pointer text-xs font-semibold text-[var(--warn-text)] tnum">
                          {warningConflicts.length} coverage notices before publishing — click to expand
                        </summary>
                        <ul className="mt-2 grid gap-1 text-xs text-[var(--warn-text)] sm:grid-cols-2">
                          {warningConflicts.map((c, idx) => (
                            <li key={`${c.code}-warn-${idx}`}>• {c.message}</li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      <ul className={`space-y-1 text-xs text-[var(--warn-text)] ${errorConflicts.length > 0 ? "mt-2 pt-2 border-t border-[var(--color-warn-border)]" : ""}`}>
                        {warningConflicts.map((c, idx) => (
                          <li key={`${c.code}-warn-${idx}`}>• {c.message}</li>
                        ))}
                      </ul>
                    ))}
                </div>
              )}

              {/* Quick Assignment Form */}
              {props.canWrite && props.shiftsEnabled && selectedRoster && (
                <form
                  onSubmit={(e) => void handleAddAssignment(e)}
                  className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Add shift or weekly day off
                    </h2>
                    {templates.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setTab("shifts")}
                        className="text-xs font-medium text-[var(--accent)] underline"
                      >
                        Create a shift type first →
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                    <div>
                      <label
                        htmlFor="asgn-emp"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Team member
                      </label>
                      <select
                        id="asgn-emp"
                        value={asgnEmployeeId}
                        onChange={(e) => setAsgnEmployeeId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      >
                        {branchEmployees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="asgn-date"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Work date
                      </label>
                      <select
                        id="asgn-date"
                        value={asgnDate}
                        onChange={(e) => setAsgnDate(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      >
                        {dates.map((d) => (
                          <option key={d} value={d}>
                            {formatShortDate(d)} ({d})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="asgn-kind"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Type
                      </label>
                      <select
                        id="asgn-kind"
                        value={asgnKind}
                        onChange={(e) =>
                          setAsgnKind(e.target.value as "SHIFT" | "WEEKLY_OFF")
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      >
                        <option value="SHIFT">Shift</option>
                        <option value="WEEKLY_OFF">Weekly day off</option>
                      </select>
                    </div>
                    {asgnKind === "SHIFT" && (
                      <div>
                        <label
                          htmlFor="asgn-shift"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Shift
                        </label>
                        <select
                          id="asgn-shift"
                          value={asgnShiftId}
                          onChange={(e) => setAsgnShiftId(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        >
                          {templates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.startTime}–{t.endTime}
                              {t.crossesMidnight ? " +1d" : ""})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {asgnKind === "SHIFT" && (
                      <div>
                        <label
                          htmlFor="asgn-policy"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Policy override (optional)
                        </label>
                        <select
                          id="asgn-policy"
                          value={asgnPolicyId}
                          onChange={(e) => setAsgnPolicyId(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        >
                          <option value="">Use branch/org rule</option>
                          {props.policies.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (v{p.version})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={
                          busy ||
                          !asgnEmployeeId ||
                          (asgnKind === "SHIFT" && !asgnShiftId)
                        }
                        className="w-full rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </div>
                  </div>

                  {/* Collapsible rotating pattern tool */}
                  <details className="mt-4 border-t border-slate-100 pt-3">
                    <summary className="cursor-pointer text-xs font-medium text-slate-600 hover:text-slate-900">
                      Bulk tool: Apply a rotating shift pattern
                    </summary>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="rot-pattern"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Repeating pattern (shift codes separated by commas; use
                          OFF for day off)
                        </label>
                        <input
                          id="rot-pattern"
                          type="text"
                          placeholder="e.g. MORN, MORN, EVE, EVE, NIGHT, OFF, OFF"
                          value={rotationPattern}
                          onChange={(e) => setRotationPattern(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                        />
                        <div className="mt-2 flex flex-wrap gap-2">
                          {branchEmployees.map((emp) => {
                            const checked = rotationEmpIds.includes(emp.id);
                            return (
                              <label
                                key={emp.id}
                                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setRotationEmpIds((prev) =>
                                      checked
                                        ? prev.filter((id) => id !== emp.id)
                                        : [...prev, emp.id],
                                    )
                                  }
                                />
                                {emp.fullName}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <div className="flex flex-col justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={rotationStagger}
                            onChange={(e) => setRotationStagger(e.target.checked)}
                          />
                          Stagger start day per person
                        </label>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) =>
                            void handleApplyRotation(e as unknown as FormEvent)
                          }
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                        >
                          Apply rotation
                        </button>
                      </div>
                    </div>
                  </details>
                </form>
              )}

              {/* Desktop & Tablet Editorial Schedule Matrix */}
              <div className="hidden overflow-x-auto editorial-scroll rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] md:block">
                {detailLoading ? (
                  <p className="p-6 text-sm text-[var(--text-muted)]">Loading schedule…</p>
                ) : (
                  <table className="min-w-full border-collapse text-xs">
                    <thead className="bg-[var(--surface-low)] border-b border-[var(--border)]">
                      <tr>
                        <th className="sticky left-0 z-10 min-w-[168px] bg-[var(--surface-low)] border-r border-[var(--border)] px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          Team member
                        </th>
                        {dates.map((d) => {
                          const hol = holidayMap.get(d);
                          const dayCov = coverage.filter((c) => c.workDate === d);
                          const filled = dayCov.reduce((acc, c) => acc + c.assignedCount, 0);
                          const needed = dayCov.reduce((acc, c) => acc + c.requiredCount, 0);
                          const hasGap = needed > 0 && filled < needed;
                          return (
                            <th
                              key={d}
                              className={`min-w-[132px] border-r last:border-r-0 border-[var(--border)] px-2.5 py-2.5 text-left align-top ${
                                hol ? "bg-[var(--err-bg)]/60" : ""
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className={`font-semibold tnum ${hol ? "text-[var(--err-text)]" : "text-[var(--text-primary)]"}`}>
                                  {formatShortDate(d)}
                                </span>
                                {needed > 0 && (
                                  <span
                                    className={`rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold tnum ${
                                      hasGap
                                        ? "bg-[var(--warn-bg)] text-[var(--warn-text)]"
                                        : "bg-[var(--ok-bg)] text-[var(--ok-text)]"
                                    }`}
                                  >
                                    {filled}/{needed}
                                  </span>
                                )}
                              </div>
                              {hol && (
                                <div className="mt-0.5 truncate text-[10px] font-semibold text-[var(--err-text)]">
                                  Holiday: {hol.name}
                                </div>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {branchEmployees.map((emp) => (
                        <tr key={emp.id} className="hover:bg-[var(--surface-low)]/60 transition-colors">
                          <td className="sticky left-0 z-10 bg-[var(--surface)] border-r border-[var(--border)] px-4 py-3 align-top">
                            <p className="font-semibold text-[var(--text-primary)] truncate">
                              {emp.fullName}
                            </p>
                            <p className="font-mono text-[10px] text-[var(--text-muted)]">
                              {emp.employeeCode}
                            </p>
                          </td>
                          {dates.map((d) => {
                            const cells =
                              assignmentsByEmpDate.get(`${emp.id}::${d}`) ?? [];
                            const hol = holidayMap.get(d);
                            return (
                              <td
                                key={d}
                                className={`align-top border-r last:border-r-0 border-[var(--border)] px-2 py-2 ${
                                  hol ? "bg-[var(--err-bg)]/25" : ""
                                }`}
                              >
                                <div className="space-y-1.5">
                                  {cells.map((a) =>
                                    a.kind === "WEEKLY_OFF" ? (
                                      <div
                                        key={a.id}
                                        className="flex items-center justify-between rounded-[var(--radius-control)] border border-dashed border-[var(--border-strong)] bg-[var(--surface-subtle)] px-2 py-1.5 text-[11px] font-medium text-[var(--text-muted)]"
                                      >
                                        <span>Day off</span>
                                        {props.canWrite && props.shiftsEnabled && (
                                          <button
                                            type="button"
                                            aria-label={`Remove day off for ${emp.fullName} on ${d}`}
                                            onClick={() =>
                                              void handleRemoveAssignment(a.id)
                                            }
                                            className="ml-1 text-[var(--text-muted)] hover:text-[var(--err-text)]"
                                          >
                                            ×
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      <div
                                        key={a.id}
                                        className={`rounded-[var(--radius-control)] border px-2 py-1.5 text-[11px] ${
                                          COLOR_BADGE[
                                            templates.find(
                                              (t) => t.id === a.shiftTemplateId,
                                            )?.color ?? "teal"
                                          ]
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1 font-semibold">
                                          <span className="truncate">
                                            {a.shiftName}
                                          </span>
                                          {props.canWrite && props.shiftsEnabled && (
                                            <button
                                              type="button"
                                              aria-label={`Remove ${a.shiftName} for ${emp.fullName} on ${d}`}
                                              onClick={() =>
                                                void handleRemoveAssignment(a.id)
                                              }
                                              className="opacity-50 hover:text-[var(--err-text)] hover:opacity-100"
                                            >
                                              ×
                                            </button>
                                          )}
                                        </div>
                                        <div className="mt-0.5 text-[11px] font-medium text-[var(--text-secondary)] tnum">
                                          {a.startTimeLocal}–{a.endTimeLocal}
                                          {a.crossesMidnight ? " +1d" : ""}
                                        </div>
                                      </div>
                                    ),
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Mobile Day-by-Day Editorial Schedule */}
              <div className="space-y-3 md:hidden">
                {dates.map((d) => {
                  const dayItems = assignments.filter((a) => a.workDate === d);
                  const hol = holidayMap.get(d);
                  const dayCov = coverage.filter((c) => c.workDate === d);
                  const filled = dayCov.reduce((acc, c) => acc + c.assignedCount, 0);
                  const needed = dayCov.reduce((acc, c) => acc + c.requiredCount, 0);
                  const hasGap = needed > 0 && filled < needed;
                  return (
                    <div
                      key={d}
                      className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
                    >
                      <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border)] ${hol ? "bg-[var(--err-bg)]/60" : "bg-[var(--surface-low)]"}`}>
                        <span className="text-[13px] font-semibold text-[var(--text-primary)] tnum">
                          {formatShortDate(d)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {hol && (
                            <span className="rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--err-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--err-text)]">
                              {hol.name}
                            </span>
                          )}
                          {needed > 0 && (
                            <span
                              className={`rounded-[var(--radius-control)] px-1.5 py-0.5 text-[10px] font-semibold tnum ${
                                hasGap
                                  ? "bg-[var(--warn-bg)] text-[var(--warn-text)]"
                                  : "bg-[var(--ok-bg)] text-[var(--ok-text)]"
                              }`}
                            >
                              {filled}/{needed} staffed
                            </span>
                          )}
                        </div>
                      </div>
                      {dayItems.length === 0 ? (
                        <p className="px-3.5 py-2.5 text-xs text-[var(--text-muted)]">
                          No assignments yet
                        </p>
                      ) : (
                        <ul className="divide-y divide-[var(--border)] text-xs">
                          {dayItems.map((a) => (
                            <li
                              key={a.id}
                              className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-[var(--text-primary)] truncate">
                                  {a.employee.fullName}
                                </p>
                                <p className="text-[11px] text-[var(--text-secondary)] tnum">
                                  {a.kind === "WEEKLY_OFF"
                                    ? "Day off"
                                    : `${a.shiftName} · ${a.startTimeLocal}–${a.endTimeLocal}${a.crossesMidnight ? " +1d" : ""}`}
                                </p>
                              </div>
                              {props.canWrite && props.shiftsEnabled && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRemoveAssignment(a.id)
                                  }
                                  className="shrink-0 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--err-text)]"
                                >
                                  Remove
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Coverage View */}
              {coverage.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Coverage summary (assigned / needed)
                  </h2>
                  <div className="mt-3 overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold text-slate-700">
                            Date
                          </th>
                          <th className="px-3 py-2 text-left font-semibold text-slate-700">
                            Shift
                          </th>
                          <th className="px-3 py-2 text-left font-semibold text-slate-700">
                            Staffed
                          </th>
                          <th className="px-3 py-2 text-left font-semibold text-slate-700">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {coverage.slice(0, 28).map((c) => (
                          <tr key={`${c.workDate}-${c.shiftTemplateId}`}>
                            <td className="px-3 py-1.5 text-slate-700">
                              {formatShortDate(c.workDate)}
                            </td>
                            <td className="px-3 py-1.5 font-medium text-slate-900">
                              {c.shiftName}
                            </td>
                            <td className="px-3 py-1.5">
                              {c.assignedCount} / {c.requiredCount}
                            </td>
                            <td className="px-3 py-1.5">
                              {c.isHoliday ? (
                                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">
                                  Holiday: {c.holidayName}
                                </span>
                              ) : c.shortage > 0 ? (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                  {c.shortage} unfilled
                                </span>
                              ) : (
                                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[#312E81]">
                                  Covered
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Revision History */}
              {revisions.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Published revision history
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Earlier revisions stay saved so past attendance resolves to
                    the exact shift, location, timezone, and rule in effect.
                  </p>
                  <ul className="mt-3 divide-y divide-slate-100 text-xs">
                    {revisions.map((rev) => (
                      <li
                        key={rev.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            v{rev.revisionNumber}
                          </span>{" "}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                            {rev.sourceAction}
                          </span>
                          <span className="ml-2 text-slate-600">
                            by {rev.publishedBy.displayName} ·{" "}
                            {rev._count.assignments} assignments
                          </span>
                          {rev.notes && (
                            <p className="mt-0.5 text-slate-500">{rev.notes}</p>
                          )}
                        </div>
                        <span className="text-slate-500">
                          {new Date(rev.publishedAt).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB: Shift types */}
      {tab === "shifts" && (
        <div className="space-y-5">
          {props.canWrite && props.shiftsEnabled && (
            <form
              onSubmit={(e) => void handleCreateTemplate(e)}
              className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Add a shift type
              </h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="tpl-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Shift name
                  </label>
                  <input
                    id="tpl-name"
                    type="text"
                    required
                    placeholder="e.g. Morning, Night"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tpl-code"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Short code (for rotations)
                  </label>
                  <input
                    id="tpl-code"
                    type="text"
                    placeholder="e.g. MORN, NIGHT"
                    value={tplCode}
                    onChange={(e) => setTplCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tpl-type"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Shift style
                  </label>
                  <select
                    id="tpl-type"
                    value={tplType}
                    onChange={(e) => setTplType(e.target.value as ShiftType)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {(Object.keys(SHIFT_TYPE_LABELS) as ShiftType[]).map((k) => (
                      <option key={k} value={k}>
                        {SHIFT_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="tpl-headcount"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Staff needed per day
                  </label>
                  <input
                    id="tpl-headcount"
                    type="number"
                    min={0}
                    max={500}
                    value={tplMinHeadcount}
                    onChange={(e) => setTplMinHeadcount(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tpl-start"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Start time (24h)
                  </label>
                  <input
                    id="tpl-start"
                    type="time"
                    required
                    value={tplStart}
                    onChange={(e) => setTplStart(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tpl-end"
                    className="block text-xs font-medium text-slate-700"
                  >
                    End time (24h)
                  </label>
                  <input
                    id="tpl-end"
                    type="time"
                    required
                    value={tplEnd}
                    onChange={(e) => setTplEnd(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                {tplType === "SPLIT" && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Second block start
                      </label>
                      <input
                        type="time"
                        value={tplSplit2Start}
                        onChange={(e) => setTplSplit2Start(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Second block end
                      </label>
                      <input
                        type="time"
                        value={tplSplit2End}
                        onChange={(e) => setTplSplit2End(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label
                    htmlFor="tpl-branch"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Branch (optional)
                  </label>
                  <select
                    id="tpl-branch"
                    value={tplBranchId}
                    onChange={(e) => setTplBranchId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {props.canCreateOrgWide && (
                      <option value="">All branches</option>
                    )}
                    {props.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="tpl-policy"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Attendance rule (optional)
                  </label>
                  <select
                    id="tpl-policy"
                    value={tplPolicyId}
                    onChange={(e) => setTplPolicyId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Use branch/org default</option>
                    {props.policies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (v{p.version})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="tpl-break"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Break minutes
                  </label>
                  <input
                    id="tpl-break"
                    type="number"
                    min={0}
                    max={240}
                    value={tplBreakMinutes}
                    onChange={(e) => setTplBreakMinutes(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tpl-color"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Badge color
                  </label>
                  <select
                    id="tpl-color"
                    value={tplColor}
                    onChange={(e) => setTplColor(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="teal">Teal</option>
                    <option value="blue">Blue</option>
                    <option value="amber">Amber</option>
                    <option value="violet">Violet</option>
                    <option value="rose">Rose</option>
                    <option value="slate">Slate</option>
                  </select>
                </div>
              </div>
              <div className="mt-4">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  Save shift type
                </button>
              </div>
            </form>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-slate-900">{t.name}</h3>
                    <p className="text-xs text-slate-500">
                      Code: {t.code} · {SHIFT_TYPE_LABELS[t.shiftType]}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${COLOR_BADGE[t.color] ?? COLOR_BADGE.teal}`}
                  >
                    {t.startTime}–{t.endTime}
                    {t.crossesMidnight ? " +1d" : ""}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  Needs {t.minimumHeadcount} staff · Break {t.breakMinutes}m
                  {t.crossesMidnight ? " · Ends next day" : ""}
                </p>
                {t.policyVersion && (
                  <p className="mt-1 text-xs text-[var(--accent)]">
                    Rule: {t.policyVersion.name} (v{t.policyVersion.version})
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: Holidays */}
      {tab === "holidays" && (
        <div className="space-y-5">
          {props.canWrite && props.shiftsEnabled && (
            <form
              onSubmit={(e) => void handleCreateHoliday(e)}
              className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Add a holiday
              </h2>
              <div className="mt-3 grid gap-4 sm:grid-cols-4">
                <div>
                  <label
                    htmlFor="hol-date"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Date
                  </label>
                  <input
                    id="hol-date"
                    type="date"
                    required
                    value={holDate}
                    onChange={(e) => setHolDate(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="hol-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Holiday name
                  </label>
                  <input
                    id="hol-name"
                    type="text"
                    required
                    placeholder="e.g. Founders Day"
                    value={holName}
                    onChange={(e) => setHolName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="hol-branch"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Applies to
                  </label>
                  <select
                    id="hol-branch"
                    value={holBranchId}
                    onChange={(e) => setHolBranchId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {props.canCreateOrgWide && (
                      <option value="">All branches</option>
                    )}
                    {props.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Add holiday
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
            {holidays.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                No holidays configured yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {holidays.map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between px-4 py-3"
                  >
                    <div>
                      <p className="font-medium text-slate-900">{h.name}</p>
                      <p className="text-xs text-slate-500">
                        {formatShortDate(h.holidayDate)} ({h.holidayDate}) ·{" "}
                        {h.workplace ? h.workplace.name : "All branches"}
                      </p>
                    </div>
                    {props.canWrite && props.shiftsEnabled && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteHoliday(h.id)}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB: Swap requests */}
      {tab === "swaps" && (
        <div className="space-y-3">
          {swaps.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600">
              No shift swap requests yet.
            </div>
          ) : (
            swaps.map((s) => (
              <div
                key={s.id}
                className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {s.requesterEmployee.fullName} ⇄ {s.targetEmployee.fullName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {s.workplace.name}:{" "}
                      {isoOnly(s.requesterAssignment.workDate)}{" "}
                      {s.requesterAssignment.shiftName ?? "Shift"} (
                      {s.requesterAssignment.startTimeLocal}–
                      {s.requesterAssignment.endTimeLocal}) ⇄{" "}
                      {isoOnly(s.targetAssignment.workDate)}{" "}
                      {s.targetAssignment.shiftName ?? "Shift"} (
                      {s.targetAssignment.startTimeLocal}–
                      {s.targetAssignment.endTimeLocal})
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Reason: {s.reason}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      s.status === "APPROVED"
                        ? "bg-[#E0E7FF] text-[#312E81]"
                        : s.status === "REJECTED"
                          ? "bg-red-100 text-red-800"
                          : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
                {s.status === "PENDING" &&
                  props.canReviewSwaps &&
                  props.shiftsEnabled && (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        placeholder="Optional decision note"
                        value={swapNotes[s.id] ?? ""}
                        onChange={(e) =>
                          setSwapNotes((prev) => ({
                            ...prev,
                            [s.id]: e.target.value,
                          }))
                        }
                        className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewSwap(s.id, "APPROVE")}
                        className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                      >
                        Approve swap
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewSwap(s.id, "REJECT")}
                        className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Decline
                      </button>
                    </div>
                  )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
