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
  RECORDED: "bg-ok-bg text-ok-text border-ok-dot/25",
  NEEDS_REVIEW: "bg-warn-bg text-warn-text border-warn-dot/25",
  REJECTED: "bg-err-bg text-err-text border-err-dot/25",
};

const STATUS_DOT: Record<string, string> = {
  RECORDED: "bg-ok-dot",
  NEEDS_REVIEW: "bg-warn-dot",
  REJECTED: "bg-err-dot",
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

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Attendance
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Hi {props.employeeName}. Record your shift and breaks at{" "}
            <span className="font-semibold text-slate-800">
              {props.scheduledWorkplace.name}
            </span>
            .
          </p>
        </div>
        <a
          href="/help#employees"
          className="inline-flex min-h-[38px] items-center rounded-lg border border-outline-soft bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-surface-container"
        >
          How to use
        </a>
      </div>

      {/* Desktop 2-column workspace split (mobile stays single-column action-first!) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">

      {/* Stitch-styled Primary Outcome Banner (shown immediately after real server response) */}
      {result && (
        <section
          role={result.punchStatus === "REJECTED" ? "alert" : "status"}
          data-testid={`punch-outcome-${result.punchStatus.toLowerCase()}`}
          className={`rounded-xl border p-4 shadow-sm ${STATUS_BADGE[result.punchStatus]}`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${STATUS_DOT[result.punchStatus]}`}
              aria-hidden="true"
            >
              {result.punchStatus === "RECORDED"
                ? "✓"
                : result.punchStatus === "NEEDS_REVIEW"
                  ? "!"
                  : "✕"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold">
                {result.punchStatus === "RECORDED"
                  ? result.deduplicated
                    ? "Already recorded"
                    : "Punch recorded"
                  : result.punchStatus === "NEEDS_REVIEW"
                    ? "Sent for manager review"
                    : "Punch rejected — outside work area"}
              </p>
              <p className="mt-1 text-sm leading-snug">{result.reason}</p>
              {result.nextAction && (
                <div className="mt-2.5 rounded-lg bg-white/80 px-3 py-2 text-xs text-slate-800">
                  <span className="font-semibold">What happens next: </span>
                  {result.nextAction}
                </div>
              )}
              {(result.punchStatus === "REJECTED" ||
                result.punchStatus === "NEEDS_REVIEW") && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReqType("LOCATION_REVIEW");
                      setReqPunchId(result.eventId ?? null);
                      setShowReviewForm(true);
                    }}
                    className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs font-semibold shadow-sm ${
                      result.punchStatus === "REJECTED"
                        ? "bg-err-dot text-white hover:opacity-95"
                        : "border border-warn-dot/30 bg-white text-warn-text hover:bg-warn-bg"
                    }`}
                  >
                    {result.punchStatus === "REJECTED"
                      ? "Request location review"
                      : "Add note for manager"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Primary Status & Punch Card */}
      <div className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 tabular-nums">
              {props.openSession
                ? `Active shift · Work date ${props.openSession.workDate}`
                : `Today · ${props.workDate}`}
            </p>
            <p className="mt-1 text-xl font-semibold text-slate-900">
              {props.openSession
                ? props.openSession.shiftName ?? "Open shift"
                : props.shift?.shiftName ??
                  (props.isUnscheduled ? "No shift published today" : "Scheduled shift")}
            </p>
            {props.shift?.startTimeLocal && props.shift?.endTimeLocal && (
              <p className="mt-0.5 text-sm text-slate-600 tabular-nums">
                {props.shift.startTimeLocal}–{props.shift.endTimeLocal}
                {props.shift.crossesMidnight ? " (ends next day)" : ""} ·{" "}
                {props.timezone}
              </p>
            )}
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
              props.openBreak
                ? "border-warn-dot/25 bg-warn-bg text-warn-text"
                : props.openSession
                  ? "border-ok-dot/25 bg-ok-bg text-ok-text"
                  : props.todaySessionStatus === "CLOSED"
                    ? "border-outline-soft bg-surface-container text-slate-700"
                    : props.todaySessionStatus === "NEEDS_REVIEW"
                      ? "border-warn-dot/25 bg-warn-bg text-warn-text"
                      : "border-info-dot/25 bg-info-bg text-info-text"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                props.openBreak || props.todaySessionStatus === "NEEDS_REVIEW"
                  ? "bg-warn-dot"
                  : props.openSession
                    ? "bg-ok-dot"
                    : props.todaySessionStatus === "CLOSED"
                      ? "bg-slate-500"
                      : "bg-info-dot"
              }`}
              aria-hidden="true"
            />
            {badgeLabel}
          </span>
        </div>

        {/* Plain-language status message from daily record */}
        {todayDaily?.employeeStatusMessage && (
          <p className="mt-3 rounded-lg border border-outline-soft bg-surface-low px-3 py-2 text-xs font-medium text-slate-800">
            {todayDaily.employeeStatusMessage}
          </p>
        )}

        <div className="mt-3 space-y-1.5 rounded-lg border border-outline-soft bg-surface-low px-3.5 py-3 text-xs text-slate-600">
          <p>
            <span className="font-semibold text-slate-800">Check-in area:</span>{" "}
            {props.openSession
              ? props.openSession.workplaceName
              : props.scheduledWorkplace.name}{" "}
            <span className="tabular-nums">
              ({props.scheduledWorkplace.geofenceRadiusMeters} m radius)
            </span>
          </p>
          <p>
            <span className="font-semibold text-slate-800">Break rule:</span>{" "}
            {BREAK_MODE_LABELS[activeBreakMode] ?? activeBreakMode}
            {activeBreakMode === "FIXED_DEDUCTION"
              ? ` (${props.fixedBreakMinutes}m deducted automatically — no break punch needed)`
              : ""}
          </p>
          {props.openBreak?.startedAt && (
            <p className="font-semibold text-warn-text tabular-nums">
              Break started at{" "}
              {new Date(props.openBreak.startedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          )}
          {props.alternateWorkplaces.length > 0 && (
            <p>
              <span className="font-semibold text-slate-800">Also approved:</span>{" "}
              {props.alternateWorkplaces
                .map((a) => `${a.name} (${a.geofenceRadiusMeters} m)`)
                .join(", ")}
            </p>
          )}
        </div>

        {props.shiftNote && !props.openSession && (
          <p className="mt-3 rounded-lg border border-warn-dot/25 bg-warn-bg px-3 py-2 text-xs text-warn-text">
            {props.shiftNote}
          </p>
        )}

        {!props.geofenceEnabled && (
          <p className="mt-3 rounded-lg border border-warn-dot/25 bg-warn-bg px-3 py-2 text-xs text-warn-text">
            Location check-in is currently turned off in Settings. You can still
            view your history or send a review request.
          </p>
        )}

        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={submitting || !props.geofenceEnabled}
            onClick={() => void handlePunch()}
            className={`w-full min-h-[52px] rounded-lg px-4 py-3.5 text-base font-semibold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-55 ${
              nextDirection === "CLOCK_OUT"
                ? "bg-brand-secondary hover:opacity-90"
                : "bg-brand-primary hover:opacity-95"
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
              className="w-full min-h-[46px] rounded-lg border border-outline-soft bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-surface-container disabled:opacity-55"
            >
              {breakBusy
                ? "Saving break..."
                : props.openBreak
                  ? "End break"
                  : "Start break"}
            </button>
          )}
        </div>

        <p className="mt-2 text-center text-xs text-slate-500">
          Your browser will ask for your current location when you tap{" "}
          {nextDirection === "CLOCK_OUT" ? "Clock out" : "Clock in"}.
        </p>

        {breakNotice && (
          <div className="mt-4 rounded-lg border border-ok-dot/25 bg-ok-bg px-3 py-2 text-xs text-ok-text">
            {breakNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-err-dot/25 bg-err-bg px-3 py-2 text-sm text-err-text"
          >
            {error}
          </div>
        )}
        {reqNotice && (
          <div className="mt-4 rounded-lg border border-ok-dot/25 bg-ok-bg px-3 py-2 text-sm text-ok-text">
            {reqNotice}
          </div>
        )}
      </div>
        </div>

        {/* Right column on desktop: daily working hours, review form, requests & punch history */}
        <div className="lg:col-span-7 space-y-5 min-w-0">

      {/* Daily Working Hours Breakdown */}
      {props.dailyRecords.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Your daily working hours
          </h2>
          <div className="mt-3 space-y-3">
            {props.dailyRecords.map((d) => (
              <div
                key={d.id}
                className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">
                      {d.workDate}
                    </span>
                    <span className="ml-1.5 text-slate-500">
                      {d.shiftName ?? "Unscheduled"}
                      {d.crossesMidnight ? " (overnight)" : ""}
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      d.status === "FINAL"
                        ? "bg-emerald-100 text-emerald-800"
                        : d.status === "OPEN"
                          ? "bg-teal-100 text-teal-800"
                          : "bg-amber-100 text-amber-900"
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
                  <p className="mt-1 font-medium text-slate-700">
                    {d.employeeStatusMessage}
                  </p>
                )}

                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded bg-white px-2 py-1.5">
                    <p className="text-[10px] text-slate-500">At work</p>
                    <p className="font-semibold text-slate-900">
                      {d.isIncomplete
                        ? "—"
                        : formatDurationMinutes(d.presenceMinutes)}
                    </p>
                  </div>
                  <div className="rounded bg-white px-2 py-1.5">
                    <p className="text-[10px] text-slate-500">Break</p>
                    <p className="font-semibold text-slate-900">
                      {d.isIncomplete
                        ? "—"
                        : formatDurationMinutes(d.deductedBreakMinutes)}
                    </p>
                  </div>
                  <div className="rounded bg-white px-2 py-1.5">
                    <p className="text-[10px] text-slate-500">
                      After breaks
                    </p>
                    <p className="font-semibold text-teal-800">
                      {d.isIncomplete
                        ? "—"
                        : formatDurationMinutes(d.netWorkingMinutes)}
                    </p>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                    {BREAK_MODE_LABELS[d.breakHandlingMode] ?? d.breakHandlingMode}
                  </span>
                  {d.isLate && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                      Late {d.lateMinutes}m
                    </span>
                  )}
                  {d.isEarlyDeparture && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                      Left {d.earlyDepartureMinutes}m early
                    </span>
                  )}
                  {d.potentialOvertimeMinutes > 0 && (
                    <span className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800">
                      OT candidate: {formatDurationMinutes(d.potentialOvertimeMinutes)}
                    </span>
                  )}
                  {d.approvedOvertimeMinutes > 0 && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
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
