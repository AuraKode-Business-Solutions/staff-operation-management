"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatDurationMinutes } from "@/modules/attendance/calculator";

interface WorkplaceSummary {
  id: string;
  code: string;
  name: string;
  timezone: string;
  geofenceRadiusMeters: number;
  latitude: number | null;
  longitude: number | null;
  allowRemoteAttendance: boolean;
}

interface PunchHistoryItem {
  id: string;
  direction: "CLOCK_IN" | "CLOCK_OUT";
  method: string;
  punchedAt: string;
  workDate: string;
  locationStatus: string;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  geofenceRadiusMeters: number | null;
  geofenceDecision: string;
  punchStatus: "RECORDED" | "REJECTED" | "NEEDS_REVIEW";
  decisionReason: string;
  matchedWorkplace?: { name: string } | null;
  scheduledWorkplace?: { name: string } | null;
}

interface ReviewItem {
  id: string;
  requestType: string;
  workDate: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedMinutes: number | null;
  employeeNote: string;
  decisionNote: string | null;
  reviewedBy?: { displayName: string } | null;
  createdAt: string;
}

interface DailySummaryItem {
  id: string;
  sessionId: string;
  workDate: string;
  breakHandlingMode: string;
  presenceMinutes: number;
  actualBreakMinutes: number;
  fixedBreakMinutes: number;
  deductedBreakMinutes: number;
  netWorkingMinutes: number;
  isLate: boolean;
  lateMinutes: number;
  isEarlyDeparture: boolean;
  earlyDepartureMinutes: number;
  isMinimumHoursShort: boolean;
  potentialOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  hasUnclosedBreak: boolean;
  isIncomplete: boolean;
  status: "OPEN" | "FINAL" | "INCOMPLETE" | "NEEDS_REVIEW";
  exceptionReasons: string[];
  employeeStatusMessage: string | null;
  payableRegularMinutes: number;
  payableOvertimeMinutes: number;
  shiftName: string | null;
  crossesMidnight: boolean;
}

export interface AttendanceClientProps {
  employeeName: string | null;
  geofenceEnabled: boolean;
  breaksEnabled: boolean;
  breakHandlingMode: string;
  fixedBreakMinutes: number;
  workDate: string;
  timezone: string;
  isUnscheduled: boolean;
  shiftNote: string | null;
  scheduledWorkplace: WorkplaceSummary | null;
  alternateWorkplaces: Array<{ id: string; name: string; geofenceRadiusMeters: number }>;
  shift: {
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
    crossesMidnight: boolean;
    revisionNumber: number;
  } | null;
  openSession: {
    id: string;
    workDate: string;
    clockInAt: string | null;
    workplaceName: string;
    shiftName: string | null;
    crossesMidnight: boolean;
    breakHandlingMode: string;
  } | null;
  openBreak: { startedAt: string | null } | null;
  todaySessionStatus: string | null;
  dailyRecords: DailySummaryItem[];
  history: PunchHistoryItem[];
  reviews: ReviewItem[];
}

const STATUS_BADGE: Record<string, string> = {
  RECORDED: "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]",
  NEEDS_REVIEW: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]",
  REJECTED: "bg-[var(--err-bg)] text-[var(--err-text)] border-[var(--color-err-border)]",
};

const STATUS_DOT: Record<string, string> = {
  RECORDED: "bg-[var(--color-ok-dot)]",
  NEEDS_REVIEW: "bg-[var(--color-warn-dot)]",
  REJECTED: "bg-[var(--color-err-dot)]",
};

const REQUEST_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSED_CLOCK_OUT: "Missed clock-out",
  LOCATION_REVIEW: "Location issue",
  UNSCHEDULED_PUNCH: "Unscheduled punch",
  BREAK_CORRECTION: "Break correction",
  OVERTIME_APPROVAL: "Overtime approval",
};

const BREAK_MODE_LABELS: Record<string, string> = {
  FIXED_DEDUCTION: "Fixed lunch deduction",
  ACTUAL_PUNCHES: "Actual break punches",
  GREATER_OF_FIXED_OR_ACTUAL: "Higher of fixed or actual",
};

function makeEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function captureBrowserLocation(): Promise<{
  locationStatus: "CAPTURED" | "PERMISSION_DENIED" | "UNAVAILABLE";
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
}> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ locationStatus: "UNAVAILABLE" });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          locationStatus: "CAPTURED",
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({ locationStatus: "PERMISSION_DENIED" });
        } else {
          resolve({ locationStatus: "UNAVAILABLE" });
        }
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  });
}

export function AttendanceClient(props: AttendanceClientProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [breakBusy, setBreakBusy] = useState(false);
  const [result, setResult] = useState<{
    punchStatus: "RECORDED" | "REJECTED" | "NEEDS_REVIEW";
    reason: string;
    nextAction: string;
    deduplicated?: boolean;
    eventId?: string;
  } | null>(null);
  const [breakNotice, setBreakNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Missed punch / location / break / overtime request form
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [reqType, setReqType] = useState<
    | "MISSED_CLOCK_IN"
    | "MISSED_CLOCK_OUT"
    | "LOCATION_REVIEW"
    | "BREAK_CORRECTION"
    | "OVERTIME_APPROVAL"
  >("LOCATION_REVIEW");
  const [reqDate, setReqDate] = useState(props.workDate);
  const [reqMinutes, setReqMinutes] = useState("");
  const [reqNote, setReqNote] = useState("");
  const [reqPunchId, setReqPunchId] = useState<string | null>(null);
  const [reqSessionId, setReqSessionId] = useState<string | null>(null);
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqNotice, setReqNotice] = useState<string | null>(null);

  if (!props.employeeName || !props.scheduledWorkplace) {
    return (
      <div className="mx-auto max-w-xl rounded-lg border border-slate-200 bg-white p-6 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Attendance</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your login isn&apos;t linked to a staff profile yet. Ask your manager
          to invite your email to a staff profile before clocking in.
        </p>
      </div>
    );
  }

  const nextDirection: "CLOCK_IN" | "CLOCK_OUT" = props.openSession
    ? "CLOCK_OUT"
    : "CLOCK_IN";
  const activeBreakMode =
    props.openSession?.breakHandlingMode ?? props.breakHandlingMode;
  const usesActualBreaks =
    props.breaksEnabled &&
    (activeBreakMode === "ACTUAL_PUNCHES" ||
      activeBreakMode === "GREATER_OF_FIXED_OR_ACTUAL");
  const todayDaily = props.dailyRecords[0] ?? null;

  async function handlePunch() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setResult(null);
    setBreakNotice(null);
    try {
      const clientEventId = makeEventId();
      const loc = await captureBrowserLocation();

      const res = await fetch("/api/v1/attendance/punch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientEventId,
          direction: nextDirection,
          method: "GEOFENCE",
          locationStatus: loc.locationStatus,
          latitude: loc.latitude ?? null,
          longitude: loc.longitude ?? null,
          accuracyMeters: loc.accuracyMeters ?? null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        deduplicated?: boolean;
        nextAction?: string;
        event?: {
          id: string;
          punchStatus: "RECORDED" | "REJECTED" | "NEEDS_REVIEW";
          decisionReason: string;
        };
        error?: { message?: string };
      };
      if (!res.ok || !body.event) {
        setError(body.error?.message ?? "Could not record your punch. Please try again.");
        return;
      }

      setResult({
        punchStatus: body.event.punchStatus,
        reason: body.event.decisionReason,
        nextAction: body.nextAction ?? "",
        deduplicated: body.deduplicated,
        eventId: body.event.id,
      });

      if (body.event.punchStatus === "REJECTED") {
        setReqType("LOCATION_REVIEW");
        setReqPunchId(body.event.id);
      }

      router.refresh();
    } catch {
      setError("Network error while sending punch. Please check your connection and retry.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBreak(eventType: "BREAK_START" | "BREAK_END") {
    if (breakBusy) return;
    setBreakBusy(true);
    setError(null);
    setBreakNotice(null);
    try {
      const res = await fetch("/api/v1/attendance/break", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientEventId: makeEventId(),
          eventType,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not record break.");
        return;
      }
      setBreakNotice(
        eventType === "BREAK_START"
          ? "Break started. Tap End break when you return."
          : "Break ended. Welcome back!",
      );
      router.refresh();
    } finally {
      setBreakBusy(false);
    }
  }

  async function handleReviewSubmit(e: FormEvent) {
    e.preventDefault();
    setReqSubmitting(true);
    setError(null);
    setReqNotice(null);
    try {
      const parsedMinutes =
        reqMinutes.trim() !== "" ? Number(reqMinutes) : null;
      const res = await fetch("/api/v1/attendance/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestType: reqType,
          workDate: reqDate,
          requestedMinutes:
            parsedMinutes !== null && Number.isFinite(parsedMinutes)
              ? parsedMinutes
              : null,
          punchEventId: reqPunchId,
          sessionId: reqSessionId ?? props.openSession?.id ?? null,
          employeeNote: reqNote.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not send request.");
        return;
      }
      setReqNote("");
      setReqMinutes("");
      setReqPunchId(null);
      setReqSessionId(null);
      setShowReviewForm(false);
      setReqNotice("Request sent to your manager for review.");
      router.refresh();
    } finally {
      setReqSubmitting(false);
    }
  }

  const badgeLabel = props.openBreak
    ? "On break"
    : props.openSession
      ? "Clocked in"
      : props.todaySessionStatus === "CLOSED"
        ? "Shift complete"
        : props.todaySessionStatus === "NEEDS_REVIEW"
          ? "Waiting for review"
          : "Not clocked in";

  const activeWorkDate = props.openSession?.workDate ?? props.workDate;
  const todayTimeline = props.history
    .filter((h) => h.workDate === activeWorkDate)
    .slice()
    .sort((a, b) => new Date(a.punchedAt).getTime() - new Date(b.punchedAt).getTime());

  return (
    <div className="w-full space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)] tnum">
            {props.scheduledWorkplace.name} · {activeWorkDate}
          </p>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Today’s attendance
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Hi {props.employeeName} — clock in, track breaks, and check today’s hours.
          </p>
        </div>
        <a
          href="/help#employees"
          className="inline-flex min-h-[36px] items-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] sm:hidden"
        >
          How to use
        </a>
      </header>

      {/* Desktop 2-column workspace split (mobile stays single-column action-first!) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">

      {/* Server-driven Thermal Receipt Confirmation */}
      {result && (
        <section
          role={result.punchStatus === "REJECTED" ? "alert" : "status"}
          data-testid={`punch-outcome-${result.punchStatus.toLowerCase()}`}
          className={`animate-receipt bento-surface overflow-hidden border-l-[4px] ${
            result.punchStatus === "RECORDED"
              ? "border-l-[var(--color-ok-dot)]"
              : result.punchStatus === "NEEDS_REVIEW"
                ? "border-l-[var(--color-warn-dot)]"
                : "border-l-[var(--color-err-dot)]"
          }`}
        >
          <div className="px-5 py-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${STATUS_DOT[result.punchStatus]}`}
                  aria-hidden="true"
                >
                  {result.punchStatus === "RECORDED"
                    ? "✓"
                    : result.punchStatus === "NEEDS_REVIEW"
                      ? "!"
                      : "✕"}
                </span>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    {result.punchStatus === "RECORDED"
                      ? "Punch receipt"
                      : result.punchStatus === "NEEDS_REVIEW"
                        ? "Saved for review"
                        : "Action needed"}
                  </p>
                  <p className="text-[15px] font-semibold text-[var(--text-primary)] leading-tight">
                    {result.punchStatus === "RECORDED"
                      ? result.deduplicated
                        ? "Already recorded"
                        : "Punch recorded"
                      : result.punchStatus === "NEEDS_REVIEW"
                        ? "Sent for manager review"
                        : "Punch rejected — outside work area"}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-[6px] border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[result.punchStatus]}`}
              >
                {result.punchStatus === "RECORDED"
                  ? "Confirmed"
                  : result.punchStatus === "NEEDS_REVIEW"
                    ? "Pending"
                    : "Rejected"}
              </span>
            </div>
            <p className="mt-2 text-[13px] leading-snug text-[var(--text-secondary)]">
              {result.reason}
            </p>
          </div>

          {/* Perforated receipt metadata */}
          <dl className="grid grid-cols-3 gap-2 border-t border-dashed border-[var(--border-strong)] bg-[var(--surface-low)] px-5 py-3 text-[11px] tnum">
            <div>
              <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Time</dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Workplace</dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)] truncate">
                {props.openSession?.workplaceName ?? props.scheduledWorkplace.name}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Status</dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                {badgeLabel}
              </dd>
            </div>
          </dl>

          {(result.nextAction ||
            result.punchStatus === "REJECTED" ||
            result.punchStatus === "NEEDS_REVIEW") && (
            <div className="border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3 space-y-2.5">
              {result.nextAction && (
                <p className="text-xs text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">Next step:</strong>{" "}
                  {result.nextAction}
                </p>
              )}
              {(result.punchStatus === "REJECTED" ||
                result.punchStatus === "NEEDS_REVIEW") && (
                <button
                  type="button"
                  onClick={() => {
                    setReqType("LOCATION_REVIEW");
                    setReqPunchId(result.eventId ?? null);
                    setShowReviewForm(true);
                  }}
                  className={`min-h-[42px] w-full sm:w-auto rounded-[var(--radius-control)] px-4 py-2 text-xs font-semibold transition-colors ${
                    result.punchStatus === "REJECTED"
                      ? "bg-[var(--color-err-dot)] text-white hover:opacity-95"
                      : "border border-[var(--color-warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] hover:opacity-90"
                  }`}
                >
                  {result.punchStatus === "REJECTED"
                    ? "Request location review"
                    : "Add note for manager"}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* Signature Smoked-Glass Focal Shift & Punch Card */}
      <div className="smoked-glass-focal rounded-[var(--radius-bento)] overflow-hidden text-[#f1f6f5]">
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#7dd3c8] tnum">
                {props.openSession
                  ? `Active shift · ${props.openSession.workDate}`
                  : `Today · ${props.workDate}`}
              </p>
              <p className="mt-1 text-[15px] font-medium text-[#d4e5e2]">
                {props.openSession
                  ? props.openSession.shiftName ?? "Open shift"
                  : props.shift?.shiftName ??
                    (props.isUnscheduled ? "No shift published today" : "Scheduled shift")}
              </p>
              {props.shift?.startTimeLocal && props.shift?.endTimeLocal && (
                <p className="mt-1 text-[32px] font-semibold leading-none tracking-[-0.03em] text-white tnum">
                  {props.shift.startTimeLocal}–{props.shift.endTimeLocal}
                  {props.shift.crossesMidnight && (
                    <span className="ml-2 align-middle text-[11px] font-semibold text-sky-200 bg-sky-400/15 border border-sky-300/30 rounded-[6px] px-1.5 py-0.5">
                      +1d
                    </span>
                  )}
                </p>
              )}
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[11px] font-semibold ${
                props.openBreak
                  ? "border-amber-300/30 bg-amber-400/15 text-amber-200"
                  : props.openSession
                    ? "border-emerald-300/30 bg-emerald-400/15 text-emerald-200"
                    : props.todaySessionStatus === "CLOSED"
                      ? "border-white/20 bg-white/10 text-[#d0dedc]"
                      : props.todaySessionStatus === "NEEDS_REVIEW"
                        ? "border-amber-300/30 bg-amber-400/15 text-amber-200"
                        : "border-teal-300/30 bg-teal-400/15 text-teal-100"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  props.openBreak || props.todaySessionStatus === "NEEDS_REVIEW"
                    ? "bg-[#fbbf24]"
                    : props.openSession
                      ? "bg-[#34d399] shadow-[0_0_8px_rgba(52,211,153,0.7)]"
                      : props.todaySessionStatus === "CLOSED"
                        ? "bg-white/50"
                        : "bg-[#4fd1c5]"
                }`}
                aria-hidden="true"
              />
              {badgeLabel}
            </span>
          </div>

          {todayDaily?.employeeStatusMessage && (
            <p className="mt-4 rounded-[var(--radius-control)] border border-white/[0.12] bg-white/[0.07] px-3.5 py-2.5 text-xs font-medium text-[#e6f1ef]">
              {todayDaily.employeeStatusMessage}
            </p>
          )}

          {props.shiftNote && !props.openSession && (
            <p className="mt-3 rounded-[var(--radius-control)] border border-amber-300/30 bg-amber-400/15 px-3 py-2 text-xs text-amber-100">
              {props.shiftNote}
            </p>
          )}

          {!props.geofenceEnabled && (
            <p className="mt-3 rounded-[var(--radius-control)] border border-amber-300/30 bg-amber-400/15 px-3 py-2 text-xs text-amber-100">
              Location check-in is currently turned off in Settings. You can still
              view your history or send a review request.
            </p>
          )}

          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              disabled={submitting || !props.geofenceEnabled}
              onClick={() => void handlePunch()}
              className={`shell-focus w-full min-h-[56px] rounded-[var(--radius-control)] px-4 py-3.5 text-[16px] font-semibold transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55 ${
                nextDirection === "CLOCK_OUT"
                  ? "bg-white text-[#0b2023] hover:bg-[#e8f2f0] shadow-[0_6px_18px_-10px_rgba(0,0,0,0.45)]"
                  : "bg-[#14b8a6] text-[#042320] hover:bg-[#2dd4bf] shadow-[0_6px_20px_-8px_rgba(20,184,166,0.55)]"
              }`}
            >
              {submitting
                ? "Checking location..."
                : nextDirection === "CLOCK_OUT"
                  ? "Clock out"
                  : "Clock in"}
            </button>

            {props.openSession && usesActualBreaks && (
              <button
                type="button"
                disabled={breakBusy}
                onClick={() =>
                  void handleBreak(props.openBreak ? "BREAK_END" : "BREAK_START")
                }
                className="shell-focus w-full min-h-[46px] rounded-[var(--radius-control)] border border-white/[0.20] bg-white/[0.08] px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/[0.14] disabled:opacity-55"
              >
                {breakBusy
                  ? "Saving break..."
                  : props.openBreak
                    ? "End break"
                    : "Start break"}
              </button>
            )}
          </div>

          <p className="mt-2.5 text-center text-[11px] text-[#9cb5b1]">
            Location is checked only when you tap{" "}
            {nextDirection === "CLOCK_OUT" ? "Clock out" : "Clock in"}.
          </p>

          {breakNotice && (
            <div className="mt-3 rounded-[var(--radius-control)] border border-emerald-300/30 bg-emerald-400/15 px-3 py-2 text-xs text-emerald-100">
              {breakNotice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-[var(--radius-control)] border border-red-300/35 bg-red-500/20 px-3 py-2 text-sm text-red-100"
            >
              {error}
            </div>
          )}
          {reqNotice && (
            <div className="mt-3 rounded-[var(--radius-control)] border border-emerald-300/30 bg-emerald-400/15 px-3 py-2 text-sm text-emerald-100">
              {reqNotice}
            </div>
          )}
        </div>

        {/* Hairline translucent metadata footer */}
        <dl className="divide-y divide-white/[0.09] border-t border-white/[0.11] bg-black/15 text-xs">
          <div className="flex items-center justify-between gap-3 px-5 py-2.5">
            <dt className="text-[#9cb5b1] font-medium">Check-in area</dt>
            <dd className="text-right font-semibold text-white tnum">
              {props.openSession
                ? props.openSession.workplaceName
                : props.scheduledWorkplace.name}{" "}
              <span className="font-normal text-[#9cb5b1]">
                ({props.scheduledWorkplace.geofenceRadiusMeters} m)
              </span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 px-5 py-2.5">
            <dt className="text-[#9cb5b1] font-medium">Break rule</dt>
            <dd className="text-right font-medium text-[#e4efed] tnum">
              {BREAK_MODE_LABELS[activeBreakMode] ?? activeBreakMode}
              {activeBreakMode === "FIXED_DEDUCTION" ? ` (${props.fixedBreakMinutes}m auto)` : ""}
            </dd>
          </div>
          {props.openBreak?.startedAt && (
            <div className="flex items-center justify-between gap-3 px-5 py-2.5 bg-amber-400/15">
              <dt className="text-amber-200 font-semibold">Break started</dt>
              <dd className="font-semibold text-amber-100 tnum">
                {new Date(props.openBreak.startedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </dd>
            </div>
          )}
          {props.alternateWorkplaces.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-5 py-2.5">
              <dt className="text-[#9cb5b1] font-medium">Also approved</dt>
              <dd className="text-right text-[#d0dedc] tnum">
                {props.alternateWorkplaces.map((a) => `${a.name} (${a.geofenceRadiusMeters} m)`).join(", ")}
              </dd>
            </div>
          )}
        </dl>
      </div>

      {/* Simple Workday Timeline for today */}
      <div className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-[var(--border)]">
          <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Today’s timeline
          </h2>
          <span className="text-[11px] text-[var(--text-muted)] tnum">{activeWorkDate}</span>
        </div>
        {todayTimeline.length === 0 && !props.openBreak ? (
          <p className="pt-3 text-xs text-[var(--text-muted)]">
            No punches recorded for today yet. Tap Clock in above to start your shift.
          </p>
        ) : (
          <ol className="mt-3 ml-1.5 space-y-3 border-l border-[var(--border-strong)] pl-4">
            {todayTimeline.map((item) => (
              <li key={item.id} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] ${STATUS_DOT[item.punchStatus]}`}
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {item.direction === "CLOCK_IN" ? "Clock in" : "Clock out"}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-secondary)] tnum">
                    {new Date(item.punchedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] tnum">
                  {item.matchedWorkplace?.name ?? item.scheduledWorkplace?.name ?? props.scheduledWorkplace?.name ?? "Branch"}
                  {" · "}
                  {item.punchStatus === "RECORDED"
                    ? "Recorded"
                    : item.punchStatus === "NEEDS_REVIEW"
                      ? "Waiting for manager review"
                      : "Outside work area"}
                </p>
              </li>
            ))}
            {props.openBreak?.startedAt && (
              <li className="relative">
                <span
                  aria-hidden="true"
                  className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] bg-[var(--color-warn-dot)]"
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--warn-text)]">
                    On break
                  </span>
                  <span className="text-xs font-medium text-[var(--warn-text)] tnum">
                    {new Date(props.openBreak.startedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </li>
            )}
          </ol>
        )}
      </div>
        </div>

        {/* Right column on desktop: daily working hours, review form, requests & punch history */}
        <div className="lg:col-span-7 space-y-5 min-w-0">

      {/* Daily Working Hours Breakdown */}
      {props.dailyRecords.length > 0 && (
        <div className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Your daily working hours
            </h2>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {props.dailyRecords.map((d) => (
              <div key={d.id} className="px-5 py-4 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[13px] font-semibold text-[var(--text-primary)] tnum">
                      {d.workDate}
                    </span>
                    <span className="ml-2 text-[var(--text-muted)]">
                      {d.shiftName ?? "Unscheduled"}
                      {d.crossesMidnight ? " (overnight)" : ""}
                    </span>
                  </div>
                  <span
                    className={`rounded-[var(--radius-control)] border px-2 py-0.5 text-[10px] font-semibold ${
                      d.status === "FINAL"
                        ? "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]"
                        : d.status === "OPEN"
                          ? "bg-[var(--accent-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal-border)]"
                          : "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
                    }`}
                  >
                    {d.status === "FINAL"
                      ? "Final"
                      : d.status === "OPEN"
                        ? "In progress"
                        : "Needs review — not final"}
                  </span>
                </div>

                {d.employeeStatusMessage && (
                  <p className="font-medium text-[var(--text-secondary)]">
                    {d.employeeStatusMessage}
                  </p>
                )}

                <div className="grid grid-cols-3 divide-x divide-[var(--border)] rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] text-center tnum">
                  <div className="px-2 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">At work</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[var(--text-primary)]">
                      {d.isIncomplete ? "—" : formatDurationMinutes(d.presenceMinutes)}
                    </p>
                  </div>
                  <div className="px-2 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Break</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[var(--text-primary)]">
                      {d.isIncomplete ? "—" : formatDurationMinutes(d.deductedBreakMinutes)}
                    </p>
                  </div>
                  <div className="px-2 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">After breaks</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[var(--color-teal-ink)]">
                      {d.isIncomplete ? "—" : formatDurationMinutes(d.netWorkingMinutes)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                    {BREAK_MODE_LABELS[d.breakHandlingMode] ?? d.breakHandlingMode}
                  </span>
                  {d.isLate && (
                    <span className="rounded-[var(--radius-control)] border border-[var(--color-warn-border)] bg-[var(--warn-bg)] px-1.5 py-0.5 font-medium text-[var(--warn-text)] tnum">
                      Late {d.lateMinutes}m
                    </span>
                  )}
                  {d.isEarlyDeparture && (
                    <span className="rounded-[var(--radius-control)] border border-[var(--color-warn-border)] bg-[var(--warn-bg)] px-1.5 py-0.5 font-medium text-[var(--warn-text)] tnum">
                      Left {d.earlyDepartureMinutes}m early
                    </span>
                  )}
                  {d.potentialOvertimeMinutes > 0 && (
                    <span className="rounded-[var(--radius-control)] border border-[var(--color-info-border)] bg-[var(--info-bg)] px-1.5 py-0.5 font-medium text-[var(--info-text)] tnum">
                      OT candidate: {formatDurationMinutes(d.potentialOvertimeMinutes)}
                    </span>
                  )}
                  {d.approvedOvertimeMinutes > 0 && (
                    <span className="rounded-[var(--radius-control)] border border-[var(--color-ok-border)] bg-[var(--ok-bg)] px-1.5 py-0.5 font-medium text-[var(--ok-text)] tnum">
                      Approved OT: {formatDurationMinutes(d.approvedOvertimeMinutes)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Request review / correction / overtime */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Need a correction or overtime approval?
            </h2>
            <p className="text-xs text-slate-600">
              Request review for a missed punch, break fix, GPS issue, or overtime.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowReviewForm((v) => !v)}
            className="shrink-0 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {showReviewForm ? "Close" : "Request review"}
          </button>
        </div>

        {showReviewForm && (
          <form
            onSubmit={(e) => void handleReviewSubmit(e)}
            className="mt-4 space-y-3 border-t border-slate-100 pt-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="req-type"
                  className="block text-xs font-medium text-slate-700"
                >
                  What do you need?
                </label>
                <select
                  id="req-type"
                  value={reqType}
                  onChange={(e) =>
                    setReqType(
                      e.target.value as
                        | "MISSED_CLOCK_IN"
                        | "MISSED_CLOCK_OUT"
                        | "LOCATION_REVIEW"
                        | "BREAK_CORRECTION"
                        | "OVERTIME_APPROVAL",
                    )
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="LOCATION_REVIEW">Location issue</option>
                  <option value="MISSED_CLOCK_IN">Missed clock-in</option>
                  <option value="MISSED_CLOCK_OUT">Missed clock-out</option>
                  <option value="BREAK_CORRECTION">Break correction</option>
                  <option value="OVERTIME_APPROVAL">Overtime approval</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="req-date"
                  className="block text-xs font-medium text-slate-700"
                >
                  Work date
                </label>
                <input
                  id="req-date"
                  type="date"
                  required
                  value={reqDate}
                  onChange={(e) => setReqDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            {(reqType === "BREAK_CORRECTION" ||
              reqType === "OVERTIME_APPROVAL") && (
              <div>
                <label
                  htmlFor="req-minutes"
                  className="block text-xs font-medium text-slate-700"
                >
                  {reqType === "BREAK_CORRECTION"
                    ? "Total break minutes"
                    : "Overtime minutes requested"}
                </label>
                <input
                  id="req-minutes"
                  type="number"
                  min={0}
                  max={720}
                  placeholder={reqType === "BREAK_CORRECTION" ? "e.g. 30" : "e.g. 60"}
                  value={reqMinutes}
                  onChange={(e) => setReqMinutes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
            <div>
              <label
                htmlFor="req-note"
                className="block text-xs font-medium text-slate-700"
              >
                Tell your manager what happened
              </label>
              <textarea
                id="req-note"
                required
                rows={2}
                placeholder="e.g. Stayed late to close the evening rush."
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={reqSubmitting}
              className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {reqSubmitting ? "Sending..." : "Send request"}
            </button>
          </form>
        )}
      </div>

      {/* Review requests status */}
      {props.reviews.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">Your requests</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-xs">
            {props.reviews.map((r) => (
              <li key={r.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">
                    {REQUEST_LABELS[r.requestType] ?? r.requestType} · {r.workDate}
                    {r.requestedMinutes !== null ? ` (${r.requestedMinutes}m)` : ""}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      r.status === "APPROVED"
                        ? "bg-emerald-100 text-emerald-800"
                        : r.status === "REJECTED"
                          ? "bg-red-100 text-red-800"
                          : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {r.status === "APPROVED"
                      ? "Approved"
                      : r.status === "REJECTED"
                        ? "Declined"
                        : "Waiting for review"}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-600">{r.employeeNote}</p>
                {r.decisionNote && (
                  <p className="mt-0.5 text-slate-500">
                    Manager ({r.reviewedBy?.displayName ?? "Reviewer"}):{" "}
                    {r.decisionNote}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Punch History */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Punch history</h2>
        {props.history.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No punches yet. Your clock-ins and clock-outs will appear here.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-xs">
            {props.history.map((h) => (
              <li key={h.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {h.direction === "CLOCK_IN" ? "Clock in" : "Clock out"} ·{" "}
                    {new Date(h.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_BADGE[h.punchStatus]}`}
                  >
                    {h.punchStatus === "RECORDED"
                      ? "Recorded"
                      : h.punchStatus === "NEEDS_REVIEW"
                        ? "Waiting for manager review"
                        : "Outside work area"}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-600">{h.decisionReason}</p>
                <p className="mt-0.5 text-slate-400">
                  Work date {h.workDate}
                  {h.matchedWorkplace ? ` · ${h.matchedWorkplace.name}` : ""}
                  {h.distanceMeters !== null ? ` · ${h.distanceMeters} m` : ""}
                  {h.accuracyMeters !== null
                    ? ` (±${Math.round(h.accuracyMeters)} m)`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
        </div>
      </div>
    </div>
  );
}
