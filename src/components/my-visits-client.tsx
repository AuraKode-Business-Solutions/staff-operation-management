"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { StatusTag } from "@/components/editorial-ui";
import {
  enqueueFieldEvent,
  listFieldOutbox,
  updateFieldOutboxItem,
  type FieldOutboxItem,
} from "@/lib/field-offline-queue";

interface VisitRow {
  id: string;
  status: string;
  scheduledDate: string;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  instructions: string | null;
  assignmentVersion: number;
  checkInAt: string | null;
  checkOutAt: string | null;
  reviewReason: string | null;
  site: {
    id: string;
    name: string;
    customerName: string;
    address: string | null;
    geofenceRadiusMeters: number;
    verificationMethod: string;
    requirePhoto: boolean;
    requireSignOff: boolean;
    countsForAttendance: boolean;
  };
  territory: { name: string } | null;
  events: Array<{
    id: string;
    eventType: string;
    verificationStatus: string;
    decisionReason: string;
    capturedAtUtc: string;
    receivedAtUtc: string;
    isOfflineSync: boolean;
  }>;
}

const VERIFY_LABELS: Record<string, string> = {
  GPS: "GPS",
  SITE_QR: "Site QR",
  GPS_OR_QR: "GPS or Site QR",
  MANUAL_REVIEW: "Manual review",
};

const STATUS_META: Record<string, { label: string; tone: "neutral" | "teal" | "ok" | "warn" | "err" }> = {
  ASSIGNED: { label: "Assigned", tone: "neutral" },
  IN_PROGRESS: { label: "In progress", tone: "teal" },
  COMPLETED: { label: "Completed", tone: "ok" },
  NEEDS_REVIEW: { label: "Needs review", tone: "warn" },
  CANCELLED: { label: "Cancelled", tone: "err" },
};

function makeClientEventId(): string {
  return `fv:${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now()}`;
}

export function MyVisitsClient(props: {
  linked: boolean;
  fieldEnabled: boolean;
  todayIso: string;
  visits: VisitRow[];
}) {
  const router = useRouter();
  const [outbox, setOutbox] = useState<FieldOutboxItem[]>([]);
  const [activeVisitId, setActiveVisitId] = useState<string>("");
  const [method, setMethod] = useState<"GPS" | "SITE_QR" | "MANUAL">("GPS");
  const [qrInput, setQrInput] = useState("");
  const [signOffName, setSignOffName] = useState("");
  const [note, setNote] = useState("");
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [offlineMode, setOfflineMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);

  async function refreshOutbox() {
    const items = await listFieldOutbox().catch(() => []);
    setOutbox(items);
  }

  async function syncPending() {
    const items = await listFieldOutbox().catch(() => []);
    const pending = items.filter((i) => i.status === "SAVED_LOCAL");
    if (pending.length === 0) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/v1/field/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          events: pending.map((p) => ({
            visitId: p.visitId,
            clientEventId: p.clientEventId,
            eventType: p.eventType,
            method: p.method,
            capturedAtUtc: p.capturedAtUtc,
            expectedAssignmentVersion: p.expectedAssignmentVersion,
            locationStatus: p.locationStatus,
            latitude: p.latitude,
            longitude: p.longitude,
            accuracyMeters: p.accuracyMeters,
            siteQrCode: p.siteQrCode,
            photoDataUrl: p.photoDataUrl,
            signOffName: p.signOffName,
            note: p.note,
            isSimulatedLocation: p.isSimulatedLocation ?? false,
          })),
        }),
      });
      if (!res.ok) {
        setBanner({ tone: "warn", text: "Could not sync yet — events stay saved on this device." });
        return;
      }
      const json = (await res.json()) as {
        results: Array<{
          clientEventId: string;
          verificationStatus: "ACCEPTED" | "REJECTED" | "NEEDS_REVIEW";
          reason: string;
          receivedAtUtc: string;
        }>;
      };
      for (const r of json.results) {
        await updateFieldOutboxItem(r.clientEventId, {
          status:
            r.verificationStatus === "ACCEPTED"
              ? "SYNCED"
              : r.verificationStatus === "REJECTED"
                ? "REJECTED"
                : "NEEDS_REVIEW",
          receivedAtUtc: r.receivedAtUtc,
          reason: r.reason,
        });
      }
      await refreshOutbox();
      setBanner({ tone: "ok", text: `Synced ${json.results.length} queued visit action(s).` });
      router.refresh();
    } catch {
      setBanner({ tone: "warn", text: "Offline — events remain saved on this device." });
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    void refreshOutbox();
    const onOnline = () => {
      void syncPending();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handlePhotoPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 200_000) {
      setBanner({ tone: "warn", text: "Choose a photo smaller than 200 KB for fast mobile upload." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setPhotoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function captureGps(): Promise<{
    locationStatus: "CAPTURED" | "PERMISSION_DENIED" | "UNAVAILABLE";
    latitude?: number;
    longitude?: number;
    accuracyMeters?: number;
  }> {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return { locationStatus: "UNAVAILABLE" };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            locationStatus: "CAPTURED",
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy,
          }),
        (err) =>
          resolve({
            locationStatus: err.code === 1 ? "PERMISSION_DENIED" : "UNAVAILABLE",
          }),
        { enableHighAccuracy: true, timeout: 10_000 },
      );
    });
  }

  async function submitEvent(visit: VisitRow, eventType: "CHECK_IN" | "CHECK_OUT") {
    setBusy(true);
    setBanner(null);
    const clientEventId = makeClientEventId();
    const capturedAtUtc = new Date().toISOString();
    try {
      const gps =
        method === "GPS"
          ? await captureGps()
          : { locationStatus: "UNAVAILABLE" as const };

      const payload: FieldOutboxItem = {
        clientEventId,
        visitId: visit.id,
        siteName: visit.site.name,
        expectedAssignmentVersion: visit.assignmentVersion,
        eventType,
        method,
        locationStatus: gps.locationStatus,
        latitude: gps.latitude ?? null,
        longitude: gps.longitude ?? null,
        accuracyMeters: gps.accuracyMeters ?? null,
        siteQrCode: method === "SITE_QR" ? qrInput.trim() : undefined,
        photoDataUrl,
        signOffName: signOffName.trim() || undefined,
        note: note.trim() || undefined,
        capturedAtUtc,
        status: "SAVED_LOCAL",
      };

      const isOfflineNow = offlineMode || (typeof navigator !== "undefined" && !navigator.onLine);
      if (isOfflineNow) {
        await enqueueFieldEvent(payload);
        await refreshOutbox();
        setActiveVisitId("");
        setQrInput("");
        setSignOffName("");
        setNote("");
        setPhotoDataUrl(undefined);
        setBanner({
          tone: "warn",
          text: "Saved on this device — will sync automatically when you reconnect (or tap Sync now).",
        });
        return;
      }

      const res = await fetch(`/api/v1/field/visits/${visit.id}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientEventId,
          eventType,
          method,
          capturedAtUtc,
          expectedAssignmentVersion: visit.assignmentVersion,
          locationStatus: gps.locationStatus,
          latitude: gps.latitude ?? null,
          longitude: gps.longitude ?? null,
          accuracyMeters: gps.accuracyMeters ?? null,
          siteQrCode: method === "SITE_QR" ? qrInput.trim() : undefined,
          photoDataUrl,
          signOffName: signOffName.trim() || undefined,
          note: note.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        verificationStatus?: "ACCEPTED" | "REJECTED" | "NEEDS_REVIEW";
        reason?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setBanner({ tone: "err", text: json.error?.message ?? "Could not record visit event." });
        return;
      }
      setActiveVisitId("");
      setQrInput("");
      setSignOffName("");
      setNote("");
      setPhotoDataUrl(undefined);
      setBanner({
        tone:
          json.verificationStatus === "ACCEPTED"
            ? "ok"
            : json.verificationStatus === "REJECTED"
              ? "err"
              : "warn",
        text: json.reason ?? "Visit updated.",
      });
      router.refresh();
    } catch {
      await enqueueFieldEvent({
        clientEventId,
        visitId: visit.id,
        siteName: visit.site.name,
        expectedAssignmentVersion: visit.assignmentVersion,
        eventType,
        method,
        locationStatus: "UNAVAILABLE",
        siteQrCode: method === "SITE_QR" ? qrInput.trim() : undefined,
        capturedAtUtc,
        status: "SAVED_LOCAL",
      });
      await refreshOutbox();
      setBanner({
        tone: "warn",
        text: "Network unavailable — Saved on this device for safe sync later.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!props.linked) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-[24px] font-semibold text-[var(--text-primary)]">My Visits</h1>
        <div className="keka-card p-6 text-sm text-[var(--text-secondary)]">
          No employee profile is linked to your account yet. Once linked, your assigned customer visits will appear here.
        </div>
      </div>
    );
  }

  const todayVisits = props.visits.filter((v) => v.scheduledDate === props.todayIso);
  const upcomingVisits = props.visits.filter((v) => v.scheduledDate !== props.todayIso);
  const pendingLocalCount = outbox.filter((o) => o.status === "SAVED_LOCAL").length;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            My Visits
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Today&apos;s customer sites and upcoming visits. Field visits stay separate from shift attendance unless enabled.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={offlineMode}
              onChange={(e) => setOfflineMode(e.target.checked)}
            />
            Queue offline
          </label>
          <button
            type="button"
            disabled={syncing || pendingLocalCount === 0}
            onClick={() => void syncPending()}
            className="h-[34px] rounded-[8px] bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-50"
          >
            {syncing ? "Syncing…" : `Sync now (${pendingLocalCount})`}
          </button>
        </div>
      </header>

      {banner && (
        <div
          role="status"
          className={`rounded-[10px] border px-4 py-3 text-sm ${
            banner.tone === "ok"
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-text)]"
              : banner.tone === "err"
                ? "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-text)]"
                : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Offline Outbox Queue */}
      {outbox.length > 0 && (
        <section className="keka-card p-4 space-y-2 text-xs">
          <h2 className="font-bold uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Device sync queue
          </h2>
          <ul className="space-y-1.5">
            {outbox.map((item) => (
              <li
                key={item.clientEventId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-subtle)] px-3 py-2"
              >
                <div>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {item.siteName} · {item.eventType === "CHECK_IN" ? "Check in" : "Check out"}
                  </span>
                  <p className="text-[11px] text-[var(--text-muted)] font-mono">
                    Captured {item.capturedAtUtc.slice(11, 19)}Z
                    {item.receivedAtUtc ? ` · Received ${item.receivedAtUtc.slice(11, 19)}Z` : ""}
                  </p>
                  {item.reason && <p className="text-[11px] text-[var(--text-secondary)]">{item.reason}</p>}
                </div>
                <StatusTag
                  tone={
                    item.status === "SYNCED"
                      ? "ok"
                      : item.status === "SAVED_LOCAL"
                        ? "teal"
                        : item.status === "REJECTED"
                          ? "err"
                          : "warn"
                  }
                >
                  {item.status === "SAVED_LOCAL"
                    ? "Saved on this device"
                    : item.status === "SYNCED"
                      ? "Synced"
                      : item.status === "REJECTED"
                        ? "Rejected"
                        : "Needs review"}
                </StatusTag>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Today's Visits */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
          Today ({todayVisits.length})
        </h2>
        {todayVisits.length === 0 ? (
          <div className="keka-card p-6 text-sm text-[var(--text-muted)]">
            No visits scheduled for today.
          </div>
        ) : (
          todayVisits.map((v) => {
            const meta = STATUS_META[v.status] ?? STATUS_META.ASSIGNED!;
            const nextAction =
              v.status === "ASSIGNED"
                ? "CHECK_IN"
                : v.status === "IN_PROGRESS"
                  ? "CHECK_OUT"
                  : null;
            const expanded = activeVisitId === v.id;
            return (
              <article key={v.id} className="keka-card p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[16px] font-bold text-[var(--text-primary)]">
                      {v.site.name}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {v.site.customerName}
                      {v.site.address ? ` · ${v.site.address}` : ""}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] tnum">
                      {v.windowStartLocal
                        ? `${v.windowStartLocal}–${v.windowEndLocal ?? ""}`
                        : "Flexible window"}{" "}
                      · Verify by {VERIFY_LABELS[v.site.verificationMethod] ?? v.site.verificationMethod} ({v.site.geofenceRadiusMeters} m)
                    </p>
                  </div>
                  <StatusTag tone={meta.tone}>{meta.label}</StatusTag>
                </div>

                {v.instructions && (
                  <p className="rounded-[8px] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {v.instructions}
                  </p>
                )}

                {v.reviewReason && v.status === "NEEDS_REVIEW" && (
                  <p className="rounded-[8px] bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--warn-text)]">
                    {v.reviewReason}
                  </p>
                )}

                {nextAction && !expanded && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveVisitId(v.id);
                      setMethod(v.site.verificationMethod === "SITE_QR" ? "SITE_QR" : "GPS");
                    }}
                    className="h-[42px] w-full sm:w-auto rounded-[9px] bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
                  >
                    {nextAction === "CHECK_IN" ? "Check in" : "Check out"}
                  </button>
                )}

                {nextAction && expanded && (
                  <div className="space-y-3 border-t border-[var(--border)] pt-3">
                    <div className="flex flex-wrap gap-2 text-xs font-semibold">
                      {(["GPS", "SITE_QR", "MANUAL"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMethod(m)}
                          className={`rounded-[7px] px-3 py-1.5 ${
                            method === m
                              ? "bg-[var(--accent)] text-white"
                              : "border border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
                          }`}
                        >
                          {m === "GPS" ? "Use GPS" : m === "SITE_QR" ? "Site QR" : "Manual review"}
                        </button>
                      ))}
                    </div>

                    {method === "SITE_QR" && (
                      <input
                        type="text"
                        placeholder="Enter site QR code (e.g. QR-SITE-...)"
                        value={qrInput}
                        onChange={(e) => setQrInput(e.target.value)}
                        className="w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
                      />
                    )}

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        placeholder="Customer sign-off name (optional)"
                        value={signOffName}
                        onChange={(e) => setSignOffName(e.target.value)}
                        className="rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-xs"
                      />
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoPick}
                        className="rounded-[8px] border border-[var(--border-strong)] px-2.5 py-1.5 text-xs"
                      />
                    </div>

                    <input
                      type="text"
                      placeholder="Short note (optional)"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-xs"
                    />

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy || !props.fieldEnabled}
                        onClick={() => void submitEvent(v, nextAction)}
                        className="h-[40px] flex-1 rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {busy
                          ? "Recording…"
                          : nextAction === "CHECK_IN"
                            ? "Confirm check in"
                            : "Confirm check out"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveVisitId("")}
                        className="h-[40px] rounded-[8px] border border-[var(--border-strong)] bg-white px-4 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

      {/* Upcoming Visits */}
      {upcomingVisits.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Upcoming &amp; other dates ({upcomingVisits.length})
          </h2>
          {upcomingVisits.map((v) => (
            <div key={v.id} className="keka-card flex flex-wrap items-center justify-between gap-2 p-4 text-xs">
              <div>
                <p className="font-bold text-[var(--text-primary)]">{v.site.name}</p>
                <p className="text-[var(--text-muted)] tnum">
                  {v.scheduledDate}
                  {v.windowStartLocal ? ` · ${v.windowStartLocal}–${v.windowEndLocal ?? ""}` : ""} · {v.site.customerName}
                </p>
              </div>
              <StatusTag tone={(STATUS_META[v.status] ?? STATUS_META.ASSIGNED!).tone}>
                {(STATUS_META[v.status] ?? STATUS_META.ASSIGNED!).label}
              </StatusTag>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
