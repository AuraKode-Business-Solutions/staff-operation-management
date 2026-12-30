"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface ReviewQueueItem {
  id: string;
  requestType: string;
  workDate: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  employeeNote: string;
  decisionNote: string | null;
  reviewedAt: string | null;
  employee: { employeeCode: string; fullName: string };
  workplace: { name: string };
  punchEvent: {
    direction: "CLOCK_IN" | "CLOCK_OUT";
    punchedAt: string;
    locationStatus: string;
    distanceMeters: number | null;
    accuracyMeters: number | null;
    geofenceRadiusMeters: number | null;
    geofenceDecision: string;
    punchStatus: string;
    decisionReason: string;
  } | null;
  reviewedBy: { displayName: string } | null;
}

interface TeamPunchItem {
  id: string;
  direction: "CLOCK_IN" | "CLOCK_OUT";
  punchedAt: string;
  workDate: string;
  punchStatus: "RECORDED" | "REJECTED" | "NEEDS_REVIEW";
  geofenceDecision: string;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  decisionReason: string;
  employee: { fullName: string; employeeCode: string };
  scheduledWorkplace: { name: string } | null;
  matchedWorkplace: { name: string } | null;
}

const REQUEST_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSED_CLOCK_OUT: "Missed clock-out",
  LOCATION_REVIEW: "Location review",
  UNSCHEDULED_PUNCH: "Unscheduled punch",
};

export function AttendanceReviewClient(props: {
  requests: ReviewQueueItem[];
  history: TeamPunchItem[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"queue" | "history">("queue");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingCount = props.requests.filter((r) => r.status === "PENDING").length;

  async function handleDecision(id: string, decision: "APPROVE" | "REJECT") {
    const decisionNote = (notes[id] ?? "").trim();
    if (decisionNote.length < 2) {
      setError("Add a brief reason before saving your decision.");
      return;
    }
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/attendance/requests/${id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, decisionNote }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not save review decision.");
        return;
      }
      setNotice(
        decision === "APPROVE"
          ? "Request approved. The original punch event was kept intact."
          : "Request declined. The original punch event was kept intact.",
      );
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Attendance reviews
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Review missed punches and uncertain location readings for your team.
          Your decision is logged separately so original punch events stay
          unchanged.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {notice}
        </div>
      )}

      <div className="flex gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab("queue")}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${
            tab === "queue"
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Review queue{pendingCount > 0 ? ` (${pendingCount})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setTab("history")}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${
            tab === "history"
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Team punch history ({props.history.length})
        </button>
      </div>

      {tab === "queue" && (
        <div className="space-y-3">
          {props.requests.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600">
              No attendance review requests right now.
            </div>
          ) : (
            props.requests.map((r) => (
              <div
                key={r.id}
                className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {r.employee.fullName}{" "}
                      <span className="font-normal text-slate-500">
                        ({r.workplace.name})
                      </span>
                    </p>
                    <p className="text-xs text-slate-600">
                      {REQUEST_LABELS[r.requestType] ?? r.requestType} · Work
                      date {r.workDate}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      r.status === "APPROVED"
                        ? "bg-emerald-100 text-emerald-800"
                        : r.status === "REJECTED"
                          ? "bg-red-100 text-red-800"
                          : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {r.status}
                  </span>
                </div>

                <p className="mt-2 text-xs text-slate-700">{r.employeeNote}</p>

                {r.punchEvent && (
                  <div className="mt-2 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">
                      Original punch (preserved):
                    </span>{" "}
                    {r.punchEvent.direction === "CLOCK_IN"
                      ? "Clock in"
                      : "Clock out"}{" "}
                    at{" "}
                    {new Date(r.punchEvent.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {r.punchEvent.locationStatus}
                    {r.punchEvent.distanceMeters !== null
                      ? ` · ${r.punchEvent.distanceMeters} m`
                      : ""}
                    {r.punchEvent.accuracyMeters !== null
                      ? ` (±${Math.round(r.punchEvent.accuracyMeters)} m)`
                      : ""}
                  </div>
                )}

                {r.status === "PENDING" ? (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      placeholder="Reason for decision (required)"
                      value={notes[r.id] ?? ""}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleDecision(r.id, "APPROVE")}
                      className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleDecision(r.id, "REJECT")}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Decided by {r.reviewedBy?.displayName ?? "Reviewer"}{" "}
                    {r.reviewedAt
                      ? `on ${new Date(r.reviewedAt).toLocaleString()}`
                      : ""}
                    {r.decisionNote ? ` — "${r.decisionNote}"` : ""}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Staff
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Punch
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Branch
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Outcome
                </th>
                <th className="px-3 py-2 text-left font-semibold text-slate-700">
                  Details
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {props.history.map((e) => (
                <tr key={e.id}>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {e.employee.fullName}
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {e.direction === "CLOCK_IN" ? "In" : "Out"} ·{" "}
                    {new Date(e.punchedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {e.matchedWorkplace?.name ??
                      e.scheduledWorkplace?.name ??
                      "—"}
                  </td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                      {e.punchStatus}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {e.decisionReason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
