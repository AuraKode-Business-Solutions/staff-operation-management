"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatShortDate } from "@/modules/rosters/time";

interface MyAssignment {
  id: string;
  shiftAssignmentId: string | null;
  workDate: string;
  kind: "SHIFT" | "WEEKLY_OFF" | "HOLIDAY";
  shiftName: string | null;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  crossesMidnight: boolean;
  timezone: string;
  revisionNumber: number;
  workplace: { name: string; code: string; timezone: string };
  roster: { name: string };
}

interface SwapCandidate {
  id: string;
  shiftAssignmentId: string | null;
  workDate: string;
  shiftName: string | null;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  employee: { id: string; fullName: string };
}

interface HolidayItem {
  id: string;
  holidayDate: string;
  name: string;
}

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  status: "UNREAD" | "READ";
  createdAt: string;
}

interface MySwapItem {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reason: string;
  requesterEmployee: { fullName: string };
  targetEmployee: { fullName: string };
  requesterAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
  };
  targetAssignment: {
    workDate: string;
    shiftName: string | null;
    startTimeLocal: string | null;
    endTimeLocal: string | null;
  };
}

function isoOnly(v: string): string {
  return v.slice(0, 10);
}

export function MyScheduleClient(props: {
  employeeName: string | null;
  assignments: MyAssignment[];
  holidays: HolidayItem[];
  swapCandidates: SwapCandidate[];
  swaps: MySwapItem[];
  notifications: NotificationItem[];
  shiftsEnabled: boolean;
}) {
  const router = useRouter();
  const [notifications, setNotifications] = useState(props.notifications);
  const myShiftAssignments = props.assignments.filter(
    (a) => a.kind === "SHIFT" && a.shiftAssignmentId,
  );

  const [myAsgnId, setMyAsgnId] = useState(
    myShiftAssignments[0]?.shiftAssignmentId ?? "",
  );
  const [targetAsgnId, setTargetAsgnId] = useState(
    props.swapCandidates[0]?.shiftAssignmentId ?? "",
  );
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const unread = notifications.filter((n) => n.status === "UNREAD");

  async function handleMarkRead(id: string) {
    const res = await fetch(`/api/v1/notifications/${id}/read`, {
      method: "POST",
    });
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, status: "READ" } : n)),
      );
    }
  }

  async function handleSwapSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/swaps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requesterAssignmentId: myAsgnId,
          targetAssignmentId: targetAsgnId,
          reason: reason.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not send swap request.");
        return;
      }
      setReason("");
      setNotice("Swap request sent to your manager for approval.");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  if (!props.employeeName) {
    return (
      <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-6 text-center">
        <h1 className="text-xl font-semibold text-slate-900">My schedule</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your login isn&apos;t linked to a staff profile yet. Ask your manager
          to invite your email to a staff record.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          My schedule
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Published shifts and days off for {props.employeeName}. Draft schedules
          stay private until your manager publishes them.
        </p>
      </div>

      {/* Unread notifications */}
      {unread.length > 0 && (
        <div className="space-y-2 rounded-lg border border-teal-200 bg-teal-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">
            Schedule updates ({unread.length})
          </p>
          {unread.map((n) => (
            <div
              key={n.id}
              className="flex items-start justify-between gap-3 rounded-md bg-white p-3 text-sm shadow-sm"
            >
              <div>
                <p className="font-medium text-slate-900">{n.title}</p>
                <p className="text-xs text-slate-600">{n.body}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleMarkRead(n.id)}
                className="shrink-0 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Mark read
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Upcoming Holidays */}
      {props.holidays.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <p className="font-semibold">Upcoming holidays</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {props.holidays.map((h) => (
              <li key={h.id}>
                {formatShortDate(isoOnly(h.holidayDate))} — {h.name}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Published Shift Cards */}
      {props.assignments.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
          <p className="text-base font-medium text-slate-900">
            Nothing published yet
          </p>
          <p className="mt-1 text-sm text-slate-600">
            When your manager publishes a schedule, your shifts and days off will
            appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {props.assignments.map((a) => (
            <div
              key={a.id}
              className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    {formatShortDate(isoOnly(a.workDate))} · Work date{" "}
                    {isoOnly(a.workDate)}
                  </p>
                  <p className="mt-0.5 text-base font-semibold text-slate-900">
                    {a.kind === "WEEKLY_OFF"
                      ? "Weekly day off"
                      : a.shiftName ?? "Scheduled shift"}
                  </p>
                </div>
                {a.kind === "SHIFT" ? (
                  <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">
                    {a.startTimeLocal}–{a.endTimeLocal}
                  </span>
                ) : (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    Off
                  </span>
                )}
              </div>

              {a.kind === "SHIFT" && (
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
                  <span>{a.workplace.name}</span>
                  <span>· {a.timezone}</span>
                  <span>· v{a.revisionNumber}</span>
                  {a.crossesMidnight && (
                    <span className="rounded bg-violet-100 px-1.5 py-0.5 font-medium text-violet-800">
                      Ends next day
                    </span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Request Shift Swap */}
      {props.shiftsEnabled &&
        myShiftAssignments.length > 0 &&
        props.swapCandidates.length > 0 && (
          <form
            onSubmit={(e) => void handleSwapSubmit(e)}
            className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="text-base font-semibold text-slate-900">
              Request a shift swap
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Trade one of your published shifts with a teammate. Your manager
              approves the change before both schedules update.
            </p>
            {error && (
              <div
                role="alert"
                className="mt-3 rounded-md bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
              >
                {error}
              </div>
            )}
            {notice && (
              <div className="mt-3 rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                {notice}
              </div>
            )}
            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="swap-mine"
                  className="block text-xs font-medium text-slate-700"
                >
                  Your shift
                </label>
                <select
                  id="swap-mine"
                  value={myAsgnId}
                  onChange={(e) => setMyAsgnId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {myShiftAssignments.map((a) => (
                    <option
                      key={a.shiftAssignmentId}
                      value={a.shiftAssignmentId!}
                    >
                      {formatShortDate(isoOnly(a.workDate))} — {a.shiftName} (
                      {a.startTimeLocal}–{a.endTimeLocal})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="swap-target"
                  className="block text-xs font-medium text-slate-700"
                >
                  Teammate&apos;s shift
                </label>
                <select
                  id="swap-target"
                  value={targetAsgnId}
                  onChange={(e) => setTargetAsgnId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {props.swapCandidates.map((c) => (
                    <option
                      key={c.shiftAssignmentId}
                      value={c.shiftAssignmentId!}
                    >
                      {c.employee.fullName} · {formatShortDate(isoOnly(c.workDate))}{" "}
                      — {c.shiftName} ({c.startTimeLocal}–{c.endTimeLocal})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="swap-reason"
                  className="block text-xs font-medium text-slate-700"
                >
                  Reason
                </label>
                <input
                  id="swap-reason"
                  type="text"
                  required
                  placeholder="e.g. Family appointment"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {submitting ? "Sending..." : "Request swap"}
              </button>
            </div>
          </form>
        )}

      {/* My swap requests */}
      {props.swaps.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Your swap requests
          </h2>
          <ul className="mt-2 divide-y divide-slate-100 text-xs">
            {props.swaps.map((s) => (
              <li key={s.id} className="flex items-start justify-between py-2">
                <div>
                  <p className="font-medium text-slate-900">
                    {s.requesterEmployee.fullName} ⇄ {s.targetEmployee.fullName}
                  </p>
                  <p className="text-slate-600">
                    {isoOnly(s.requesterAssignment.workDate)} ⇄{" "}
                    {isoOnly(s.targetAssignment.workDate)} · {s.reason}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  {s.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
