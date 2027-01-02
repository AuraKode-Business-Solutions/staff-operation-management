"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { StatusTag } from "@/components/editorial-ui";

interface TerritoryRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  workplaceId: string | null;
}

interface SiteRow {
  id: string;
  code: string;
  name: string;
  customerName: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusMeters: number;
  verificationMethod: string;
  countsForAttendance: boolean;
  requirePhoto: boolean;
  requireSignOff: boolean;
  siteQrHint: string | null;
  territory: { id: string; name: string } | null;
}

interface VisitEventRow {
  id: string;
  eventType: string;
  methodUsed: string;
  capturedAtUtc: string;
  receivedAtUtc: string;
  isOfflineSync: boolean;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  verificationStatus: string;
  decisionReason: string;
  conflictCode: string | null;
  photoDataUrl: string | null;
  signOffName: string | null;
  note: string | null;
  attendancePunchEventId: string | null;
}

interface VisitRow {
  id: string;
  status: string;
  scheduledDate: string;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  instructions: string | null;
  assignmentVersion: number;
  recurrenceGroupId: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  reviewReason: string | null;
  cancelReason: string | null;
  decisionNote: string | null;
  site: {
    id: string;
    name: string;
    customerName: string;
    address: string | null;
    verificationMethod: string;
    countsForAttendance: boolean;
  };
  territory: { id: string; name: string } | null;
  employee: { id: string; employeeCode: string; fullName: string };
  events: VisitEventRow[];
}

interface EmpOption {
  id: string;
  employeeCode: string;
  fullName: string;
}

const STATUS_BADGE: Record<string, { label: string; tone: "neutral" | "teal" | "ok" | "warn" | "err" }> = {
  ASSIGNED: { label: "Assigned", tone: "neutral" },
  IN_PROGRESS: { label: "In progress", tone: "teal" },
  COMPLETED: { label: "Completed", tone: "ok" },
  NEEDS_REVIEW: { label: "Needs review", tone: "warn" },
  CANCELLED: { label: "Cancelled", tone: "err" },
};

const VERIFY_LABELS: Record<string, string> = {
  GPS: "GPS",
  SITE_QR: "Site QR",
  GPS_OR_QR: "GPS or Site QR",
  MANUAL_REVIEW: "Manual review",
};

function makeKey(prefix: string): string {
  return `${prefix}:${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now()}`;
}

export function FieldAdminClient(props: {
  fieldEnabled: boolean;
  territories: TerritoryRow[];
  sites: SiteRow[];
  visits: VisitRow[];
  employees: EmpOption[];
  workplaces: Array<{ id: string; name: string }>;
  todayIso: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"board" | "assign" | "sites">("board");
  const [selectedVisitId, setSelectedVisitId] = useState<string>(
    props.visits[0]?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newQrBanner, setNewQrBanner] = useState<{ siteName: string; token: string } | null>(null);

  // Assign visit state
  const [aSiteId, setASiteId] = useState(props.sites[0]?.id ?? "");
  const [aEmpId, setAEmpId] = useState(props.employees[0]?.id ?? "");
  const [aDate, setADate] = useState(props.todayIso);
  const [aStart, setAStart] = useState("10:00");
  const [aEnd, setAEnd] = useState("11:30");
  const [aNotes, setANotes] = useState("");
  const [aRec, setARec] = useState<"NONE" | "DAILY" | "WEEKLY">("NONE");
  const [aCount, setACount] = useState(1);
  const [aKey, setAKey] = useState(() => makeKey("visit"));

  // Review / Reassign / Cancel state
  const [revNote, setRevNote] = useState("");
  const [reassignEmpId, setReassignEmpId] = useState(props.employees[0]?.id ?? "");
  const [reassignReason, setReassignReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  // Territory & site forms
  const [tCode, setTCode] = useState("");
  const [tName, setTName] = useState("");
  const [tWpId, setTWpId] = useState(props.workplaces[0]?.id ?? "");
  const [sCode, setSCode] = useState("");
  const [sName, setSName] = useState("");
  const [sCustomer, setSCustomer] = useState("");
  const [sAddr, setSAddr] = useState("");
  const [sTerrId, setSTerrId] = useState(props.territories[0]?.id ?? "");
  const [sLat, setSLat] = useState("");
  const [sLon, setSLon] = useState("");
  const [sRadius, setSRadius] = useState("75");
  const [sMethod, setSMethod] = useState("GPS_OR_QR");
  const [sCountsAtt, setSCountsAtt] = useState(false);

  const selectedVisit =
    props.visits.find((v) => v.id === selectedVisitId) ?? props.visits[0] ?? null;

  const counts = {
    assigned: props.visits.filter((v) => v.status === "ASSIGNED").length,
    inProgress: props.visits.filter((v) => v.status === "IN_PROGRESS").length,
    completed: props.visits.filter((v) => v.status === "COMPLETED").length,
    review: props.visits.filter((v) => v.status === "NEEDS_REVIEW").length,
  };

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/field/visits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          siteId: aSiteId,
          assignedEmployeeId: aEmpId,
          scheduledDate: aDate,
          windowStartLocal: aStart || undefined,
          windowEndLocal: aEnd || undefined,
          instructions: aNotes.trim() || undefined,
          recurrence: aRec,
          recurrenceCount: aRec === "NONE" ? 1 : aCount,
          idempotencyKey: aKey,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        visits?: Array<{ id: string }>;
        duplicateCount?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Could not assign visit.");
        return;
      }
      setANotes("");
      setAKey(makeKey("visit"));
      setNotice(
        `Assigned ${json.visits?.length ?? 1} visit(s)` +
          (json.duplicateCount ? ` (${json.duplicateCount} duplicate skipped).` : "."),
      );
      setTab("board");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleVisitAction(
    path: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    if (!selectedVisit) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/field/visits/${selectedVisit.id}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? `Action failed (${path}).`);
        return;
      }
      setRevNote("");
      setReassignReason("");
      setCancelReason("");
      setNotice(successMsg);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTerritory(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/field/territories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: tCode.trim(),
          name: tName.trim(),
          workplaceId: tWpId || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Could not create territory.");
        return;
      }
      setTCode("");
      setTName("");
      setNotice("Territory created.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNewQrBanner(null);
    try {
      const res = await fetch("/api/v1/field/sites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: sCode.trim(),
          name: sName.trim(),
          customerName: sCustomer.trim(),
          territoryId: sTerrId || null,
          address: sAddr.trim() || undefined,
          latitude: sLat ? Number(sLat) : null,
          longitude: sLon ? Number(sLon) : null,
          geofenceRadiusMeters: Number(sRadius) || 75,
          verificationMethod: sMethod,
          countsForAttendance: sCountsAtt,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        site?: { name: string };
        siteQrToken?: string | null;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Could not create customer site.");
        return;
      }
      if (json.siteQrToken && json.site) {
        setNewQrBanner({ siteName: json.site.name, token: json.siteQrToken });
      }
      setSCode("");
      setSName("");
      setSCustomer("");
      setSAddr("");
      setSLat("");
      setSLon("");
      setNotice("Customer site saved (kept separate from shift attendance branches).");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Field assignments &amp; visits
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Organize customer sites into territories, assign one-time or recurring visits, and review geotagged check-ins.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Field sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-[9px] border border-[var(--border)] bg-white p-1 text-xs font-semibold"
        >
          {[
            { id: "board" as const, label: `Visits board (${props.visits.length})` },
            { id: "assign" as const, label: "Assign visit" },
            { id: "sites" as const, label: `Sites & territories (${props.sites.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-[7px] px-3 py-1.5 whitespace-nowrap ${
                tab === t.id
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {!props.fieldEnabled && (
        <div className="rounded-[10px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-3 text-sm text-[var(--warn-text)]">
          The Field Sales module is currently disabled in Settings. Historical visits remain readable, while new assignments and check-ins are blocked.
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-[10px] border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]">
          {notice}
        </div>
      )}
      {newQrBanner && (
        <div className="rounded-[10px] border border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)]">
          <strong>Save this Site QR code now</strong> for {newQrBanner.siteName} (shown once):{" "}
          <span className="font-mono font-bold text-[var(--accent)]">{newQrBanner.token}</span>
        </div>
      )}

      {/* TAB: VISITS BOARD */}
      {tab === "board" && (
        <div className="space-y-4">
          <section className="keka-card grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] overflow-hidden text-xs">
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Assigned</p>
              <p className="mt-0.5 text-xl font-bold text-[var(--text-primary)] tnum">{counts.assigned}</p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">In progress</p>
              <p className="mt-0.5 text-xl font-bold text-[var(--accent)] tnum">{counts.inProgress}</p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Completed</p>
              <p className="mt-0.5 text-xl font-bold text-[var(--ok-text)] tnum">{counts.completed}</p>
            </div>
            <div className="p-4">
              <p className="text-[var(--text-muted)]">Needs review</p>
              <p className="mt-0.5 text-xl font-bold text-[var(--warn-text)] tnum">{counts.review}</p>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
            <div className="lg:col-span-5 space-y-2">
              {props.visits.length === 0 ? (
                <div className="keka-card p-8 text-center text-sm text-[var(--text-muted)]">
                  No visits assigned yet. Open the <strong>Assign visit</strong> tab to schedule one.
                </div>
              ) : (
                props.visits.map((v) => {
                  const meta = STATUS_BADGE[v.status] ?? STATUS_BADGE.ASSIGNED!;
                  const active = v.id === selectedVisit?.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedVisitId(v.id)}
                      className={`w-full rounded-[12px] border p-3.5 text-left transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                          : "border-[var(--border)] bg-white hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {v.site.name}
                          </p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {v.employee.fullName} · {v.scheduledDate}
                            {v.windowStartLocal ? ` · ${v.windowStartLocal}–${v.windowEndLocal ?? ""}` : ""}
                          </p>
                        </div>
                        <StatusTag tone={meta.tone}>{meta.label}</StatusTag>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="lg:col-span-7 min-w-0">
              {selectedVisit && (
                <section className="keka-card p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[18px] font-bold text-[var(--text-primary)]">
                          {selectedVisit.site.name}
                        </h2>
                        <StatusTag tone={(STATUS_BADGE[selectedVisit.status] ?? STATUS_BADGE.ASSIGNED!).tone}>
                          {(STATUS_BADGE[selectedVisit.status] ?? STATUS_BADGE.ASSIGNED!).label}
                        </StatusTag>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {selectedVisit.site.customerName} · Assigned to{" "}
                        <strong>{selectedVisit.employee.fullName}</strong> ({selectedVisit.employee.employeeCode})
                      </p>
                      <p className="text-xs text-[var(--text-muted)] tnum">
                        {selectedVisit.scheduledDate}
                        {selectedVisit.windowStartLocal
                          ? ` · ${selectedVisit.windowStartLocal}–${selectedVisit.windowEndLocal ?? ""}`
                          : ""}{" "}
                        · Verification: {VERIFY_LABELS[selectedVisit.site.verificationMethod] ?? selectedVisit.site.verificationMethod} · Assignment v{selectedVisit.assignmentVersion}
                        {selectedVisit.site.countsForAttendance ? " · Counts for attendance" : " · Separate from shift attendance"}
                      </p>
                    </div>
                  </div>

                  {selectedVisit.instructions && (
                    <p className="rounded-[8px] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                      <strong>Instructions:</strong> {selectedVisit.instructions}
                    </p>
                  )}

                  {selectedVisit.status === "NEEDS_REVIEW" && (
                    <div className="rounded-[10px] border border-[var(--warn-border)] bg-[var(--warn-bg)] p-4 space-y-2.5">
                      <p className="text-xs font-semibold text-[var(--warn-text)]">
                        Review required: {selectedVisit.reviewReason ?? "Verification needs manager confirmation."}
                      </p>
                      <input
                        type="text"
                        placeholder="Decision note (required)"
                        value={revNote}
                        onChange={(e) => setRevNote(e.target.value)}
                        className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy || revNote.trim().length < 2}
                          onClick={() =>
                            void handleVisitAction(
                              "review",
                              { decision: "APPROVE", note: revNote.trim() },
                              "Visit approved.",
                            )
                          }
                          className="h-[34px] rounded-[8px] bg-[var(--ok-text)] px-3.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy || revNote.trim().length < 2}
                          onClick={() =>
                            void handleVisitAction(
                              "review",
                              { decision: "REJECT", note: revNote.trim() },
                              "Visit event rejected.",
                            )
                          }
                          className="h-[34px] rounded-[8px] border border-[var(--err-border)] bg-white px-3.5 text-xs font-semibold text-[var(--err-text)] disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Reassign & Cancel */}
                  {selectedVisit.status !== "COMPLETED" &&
                    selectedVisit.status !== "CANCELLED" && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-[var(--border)] pt-3">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                            Reassign visit
                          </label>
                          <select
                            value={reassignEmpId}
                            onChange={(e) => setReassignEmpId(e.target.value)}
                            className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs"
                          >
                            {props.employees.map((e) => (
                              <option key={e.id} value={e.id}>
                                {e.fullName} ({e.employeeCode})
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            placeholder="Reason for reassignment"
                            value={reassignReason}
                            onChange={(e) => setReassignReason(e.target.value)}
                            className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy || reassignReason.trim().length < 3}
                            onClick={() =>
                              void handleVisitAction(
                                "reassign",
                                { newEmployeeId: reassignEmpId, reason: reassignReason.trim() },
                                "Visit reassigned and audit recorded.",
                              )
                            }
                            className="h-[32px] w-full rounded-[7px] border border-[var(--border-strong)] bg-white text-xs font-semibold text-[var(--text-primary)] disabled:opacity-50"
                          >
                            Reassign
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                            Cancel visit
                          </label>
                          <input
                            type="text"
                            placeholder="Reason for cancellation"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy || cancelReason.trim().length < 3}
                            onClick={() =>
                              void handleVisitAction(
                                "cancel",
                                { reason: cancelReason.trim() },
                                "Visit cancelled and audit recorded.",
                              )
                            }
                            className="h-[32px] w-full rounded-[7px] border border-[var(--err-border)] bg-[var(--err-bg)] text-xs font-semibold text-[var(--err-text)] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Event History & Evidence */}
                  <div className="border-t border-[var(--border)] pt-3 space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      Verification &amp; evidence log ({selectedVisit.events.length})
                    </h3>
                    {selectedVisit.events.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">No check-ins recorded yet.</p>
                    ) : (
                      <ul className="space-y-2 text-xs">
                        {selectedVisit.events.map((ev) => (
                          <li key={ev.id} className="rounded-[9px] bg-[var(--surface-subtle)] p-3 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">
                                {ev.eventType === "CHECK_IN" ? "Check-in" : "Check-out"} ({ev.methodUsed})
                                {ev.isOfflineSync ? " · Synced from offline" : ""}
                                {ev.conflictCode ? ` · Conflict: ${ev.conflictCode}` : ""}
                              </span>
                              <StatusTag
                                tone={
                                  ev.verificationStatus === "ACCEPTED"
                                    ? "ok"
                                    : ev.verificationStatus === "REJECTED"
                                      ? "err"
                                      : "warn"
                                }
                              >
                                {ev.verificationStatus}
                              </StatusTag>
                            </div>
                            <p className="text-[var(--text-secondary)]">{ev.decisionReason}</p>
                            <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                              Captured: {ev.capturedAtUtc.slice(0, 19).replace("T", " ")}Z · Received:{" "}
                              {ev.receivedAtUtc.slice(0, 19).replace("T", " ")}Z
                              {ev.distanceMeters !== null ? ` · ${ev.distanceMeters} m` : ""}
                              {ev.accuracyMeters !== null ? ` (±${Math.round(ev.accuracyMeters)} m)` : ""}
                            </p>
                            {ev.signOffName && (
                              <p className="text-[var(--text-secondary)]">
                                Customer sign-off: <strong>{ev.signOffName}</strong>
                              </p>
                            )}
                            {ev.photoDataUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={ev.photoDataUrl}
                                alt="Visit evidence"
                                className="mt-1 max-h-40 rounded-[8px] border border-[var(--border)]"
                              />
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: ASSIGN VISIT */}
      {tab === "assign" && (
        <form onSubmit={(e) => void handleAssign(e)} className="keka-card max-w-2xl p-5 space-y-4">
          <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
            Assign one-time or recurring visit
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-[var(--text-muted)]">Customer site</label>
              <select
                required
                value={aSiteId}
                onChange={(e) => setASiteId(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                {props.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.customerName})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--text-muted)]">Assigned rep</label>
              <select
                required
                value={aEmpId}
                onChange={(e) => setAEmpId(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                {props.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--text-muted)]">Date</label>
              <input
                type="date"
                required
                value={aDate}
                onChange={(e) => setADate(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-[var(--text-muted)]">From</label>
                <input
                  type="time"
                  value={aStart}
                  onChange={(e) => setAStart(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-2 text-sm tnum"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text-muted)]">To</label>
                <input
                  type="time"
                  value={aEnd}
                  onChange={(e) => setAEnd(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-2 text-sm tnum"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--text-muted)]">Repeat</label>
              <select
                value={aRec}
                onChange={(e) => setARec(e.target.value as typeof aRec)}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
              >
                <option value="NONE">One-time visit</option>
                <option value="DAILY">Daily</option>
                <option value="WEEKLY">Weekly</option>
              </select>
            </div>
            {aRec !== "NONE" && (
              <div>
                <label className="text-xs font-semibold text-[var(--text-muted)]">Occurrences</label>
                <input
                  type="number"
                  min={2}
                  max={12}
                  value={aCount}
                  onChange={(e) => setACount(Number(e.target.value) || 2)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm tnum"
                />
              </div>
            )}
          </div>
          <div>
            <label className="text-xs font-semibold text-[var(--text-muted)]">Instructions</label>
            <textarea
              rows={2}
              placeholder="e.g. Check grinder calibration and collect feedback from store manager."
              value={aNotes}
              onChange={(e) => setANotes(e.target.value)}
              className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !props.fieldEnabled}
            className="h-[40px] rounded-[8px] bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            Assign visit
          </button>
        </form>
      )}

      {/* TAB: SITES & TERRITORIES */}
      {tab === "sites" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={(e) => void handleCreateTerritory(e)} className="keka-card p-4 space-y-2.5">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Add territory</h2>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. BLR-S)"
                  value={tCode}
                  onChange={(e) => setTCode(e.target.value)}
                  className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Territory name"
                  value={tName}
                  onChange={(e) => setTName(e.target.value)}
                  className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                />
              </div>
              <select
                value={tWpId}
                onChange={(e) => setTWpId(e.target.value)}
                className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs"
              >
                {props.workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    Owning branch: {w.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy || !props.fieldEnabled}
                className="h-[36px] w-full rounded-[8px] border border-[var(--border-strong)] bg-white text-xs font-semibold"
              >
                Create territory
              </button>
            </form>

            <form onSubmit={(e) => void handleCreateSite(e)} className="keka-card p-4 space-y-2.5">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Add customer / job site</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Customer sites stay distinct from shift clock-in branches.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <input type="text" required placeholder="Code (SITE-01)" value={sCode} onChange={(e) => setSCode(e.target.value)} className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs" />
                <input type="text" required placeholder="Site name" value={sName} onChange={(e) => setSName(e.target.value)} className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs" />
              </div>
              <input type="text" required placeholder="Customer name" value={sCustomer} onChange={(e) => setSCustomer(e.target.value)} className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs" />
              <input type="text" placeholder="Address" value={sAddr} onChange={(e) => setSAddr(e.target.value)} className="w-full rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs" />
              <select value={sTerrId} onChange={(e) => setSTerrId(e.target.value)} className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs">
                <option value="">No territory</option>
                {props.territories.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input type="text" placeholder="Lat" value={sLat} onChange={(e) => setSLat(e.target.value)} className="rounded-[8px] border border-[var(--border-strong)] px-2 py-1.5 text-xs tnum" />
                <input type="text" placeholder="Lng" value={sLon} onChange={(e) => setSLon(e.target.value)} className="rounded-[8px] border border-[var(--border-strong)] px-2 py-1.5 text-xs tnum" />
                <input type="number" min={10} max={5000} value={sRadius} onChange={(e) => setSRadius(e.target.value)} className="rounded-[8px] border border-[var(--border-strong)] px-2 py-1.5 text-xs tnum" />
              </div>
              <select value={sMethod} onChange={(e) => setSMethod(e.target.value)} className="w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs">
                <option value="GPS_OR_QR">GPS or Site QR</option>
                <option value="GPS">GPS only</option>
                <option value="SITE_QR">Site QR only</option>
                <option value="MANUAL_REVIEW">Manual review</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input type="checkbox" checked={sCountsAtt} onChange={(e) => setSCountsAtt(e.target.checked)} />
                Allow visits here to count toward shift attendance
              </label>
              <button
                type="submit"
                disabled={busy || !props.fieldEnabled}
                className="h-[38px] w-full rounded-[8px] bg-[var(--accent)] text-xs font-semibold text-white disabled:opacity-50"
              >
                Create customer site
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-3">
            {props.sites.map((s) => (
              <article key={s.id} className="keka-card p-4 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[var(--text-primary)]">{s.name}</p>
                    <p className="text-[var(--text-muted)]">
                      {s.customerName} · {s.territory?.name ?? "Unassigned"} · {s.code}
                    </p>
                  </div>
                  <StatusTag tone={s.countsForAttendance ? "teal" : "neutral"}>
                    {s.countsForAttendance ? "Counts for attendance" : "Visits only"}
                  </StatusTag>
                </div>
                <p className="text-[var(--text-secondary)]">
                  {s.address ?? "No address entered"} · Verification: {VERIFY_LABELS[s.verificationMethod] ?? s.verificationMethod} · {s.geofenceRadiusMeters} m
                  {s.siteQrHint ? ` · QR ••••${s.siteQrHint}` : ""}
                </p>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
