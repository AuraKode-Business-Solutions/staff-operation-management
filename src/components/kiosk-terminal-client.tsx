"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  enqueueOfflinePunch,
  listOutboxPunches,
  updateOutboxPunch,
  type OutboxPunchItem,
} from "@/lib/offline-queue";

interface PairedDevice {
  deviceToken: string;
  device: {
    id: string;
    deviceCode: string;
    label: string;
    organizationName: string;
    workplaceId: string;
    workplaceName: string;
    timezone: string;
  };
}

interface FeedbackState {
  tone: "RECORDED" | "SAVED_LOCAL" | "NEEDS_REVIEW" | "REJECTED";
  title: string;
  message: string;
  employeeName?: string;
  direction?: "CLOCK_IN" | "CLOCK_OUT";
  capturedAtUtc?: string;
  receivedAtUtc?: string;
}

const STORAGE_KEY = "staff_ops_kiosk_pairing_v1";

function makeEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ksk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function KioskTerminalClient() {
  const [paired, setPaired] = useState<PairedDevice | null>(null);
  const [pairingCode, setPairingCode] = useState("");
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);

  const [mode, setMode] = useState<"PIN" | "BADGE">("PIN");
  const [employeeCode, setEmployeeCode] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);

  const [isOnline, setIsOnline] = useState(true);
  const [outbox, setOutbox] = useState<OutboxPunchItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [countdown, setCountdown] = useState<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const resetToNeutral = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setFeedback(null);
    setCountdown(0);
    setEmployeeCode("");
    setSecret("");
  }, []);

  const showTimedFeedback = useCallback(
    (next: FeedbackState, seconds = 4) => {
      if (timerRef.current) clearInterval(timerRef.current);
      setFeedback(next);
      setEmployeeCode("");
      setSecret("");
      setCountdown(seconds);
      let left = seconds;
      timerRef.current = setInterval(() => {
        left -= 1;
        if (left <= 0) {
          resetToNeutral();
        } else {
          setCountdown(left);
        }
      }, 1000);
    },
    [resetToNeutral],
  );

  const refreshOutbox = useCallback(async () => {
    const items = await listOutboxPunches().catch(() => []);
    setOutbox(items);
    return items;
  }, []);

  const syncQueue = useCallback(
    async (deviceOverride?: PairedDevice | null) => {
      const target = deviceOverride ?? paired;
      if (!target || syncing) return;
      const items = await listOutboxPunches().catch(() => []);
      const pending = items.filter((i) => i.status === "SAVED_LOCAL" && i.secret);
      if (pending.length === 0) return;

      setSyncing(true);
      try {
        const res = await fetch("/api/v1/kiosk/sync", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${target.deviceToken}`,
          },
          body: JSON.stringify({
            events: pending.map((p) => ({
              clientEventId: p.clientEventId,
              direction: p.direction,
              credentialType: p.credentialType,
              employeeCode: p.employeeCode,
              secret: p.secret,
              capturedAtUtc: p.capturedAtUtc,
            })),
          }),
        });
        if (!res.ok) return;
        const body = (await res.json()) as {
          results: Array<{
            clientEventId: string;
            status: "SYNCED" | "NEEDS_REVIEW" | "REJECTED";
            reason: string;
            receivedAtUtc: string;
          }>;
        };
        for (const r of body.results) {
          await updateOutboxPunch(r.clientEventId, {
            status: r.status,
            reason: r.reason,
            receivedAtUtc: r.receivedAtUtc,
          });
        }
        await refreshOutbox();
      } catch {
        // Still offline — leave items safely in IndexedDB.
      } finally {
        setSyncing(false);
      }
    },
    [paired, syncing, refreshOutbox],
  );

  // Hydrate pairing & IndexedDB queue on mount + sync on reopen / reconnect
  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    let restored: PairedDevice | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        restored = JSON.parse(raw) as PairedDevice;
        setPaired(restored);
      }
    } catch {
      restored = null;
    }
    void refreshOutbox().then(() => {
      if (restored && typeof navigator !== "undefined" && navigator.onLine) {
        void syncQueue(restored);
      }
    });

    const onOnline = () => {
      setIsOnline(true);
      void syncQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (timerRef.current) clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePair(e: FormEvent) {
    e.preventDefault();
    setPairingBusy(true);
    setPairError(null);
    try {
      const res = await fetch("/api/v1/kiosk/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pairingCode: pairingCode.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        deviceToken?: string;
        device?: PairedDevice["device"];
        error?: { message?: string };
      };
      if (!res.ok || !body.deviceToken || !body.device) {
        setPairError(body.error?.message ?? "Could not pair kiosk.");
        return;
      }
      const next: PairedDevice = {
        deviceToken: body.deviceToken,
        device: body.device,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setPaired(next);
      setPairingCode("");
    } catch {
      setPairError("Network error. Connect to the internet to pair this kiosk.");
    } finally {
      setPairingBusy(false);
    }
  }

  function handleUnpair() {
    localStorage.removeItem(STORAGE_KEY);
    setPaired(null);
    resetToNeutral();
  }

  async function submitPunch(direction: "CLOCK_IN" | "CLOCK_OUT") {
    if (!paired || busy) return;
    if (mode === "PIN" && !employeeCode.trim()) {
      showTimedFeedback({
        tone: "REJECTED",
        title: "Enter your Employee ID",
        message: "Example: BL-001 along with your 4-digit PIN.",
      }, 3);
      return;
    }
    if (!secret.trim()) {
      showTimedFeedback({
        tone: "REJECTED",
        title: mode === "PIN" ? "Enter your PIN" : "Scan or enter your badge",
        message: "Your PIN or badge code is required to record attendance.",
      }, 3);
      return;
    }

    setBusy(true);
    const clientEventId = makeEventId();
    const capturedAtUtc = new Date().toISOString();
    const codeSnapshot = mode === "PIN" ? employeeCode.trim().toUpperCase() : undefined;
    const secretSnapshot = secret.trim();

    const saveOffline = async (msg: string) => {
      await enqueueOfflinePunch({
        clientEventId,
        direction,
        credentialType: mode,
        employeeCode: codeSnapshot,
        secret: secretSnapshot,
        capturedAtUtc,
        status: "SAVED_LOCAL",
        reason: msg,
      });
      await refreshOutbox();
      showTimedFeedback({
        tone: "SAVED_LOCAL",
        title: "Saved on this device",
        message:
          "You're offline. This punch is safely queued and will sync automatically when the internet returns.",
        direction,
        capturedAtUtc,
      });
    };

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await saveOffline("Queued while offline.");
        return;
      }

      const res = await fetch("/api/v1/kiosk/punch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${paired.deviceToken}`,
        },
        body: JSON.stringify({
          clientEventId,
          direction,
          credentialType: mode,
          employeeCode: codeSnapshot,
          secret: secretSnapshot,
          capturedAtUtc,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        punchStatus?: "RECORDED" | "NEEDS_REVIEW" | "REJECTED";
        employeeDisplayName?: string;
        direction?: "CLOCK_IN" | "CLOCK_OUT";
        capturedAtUtc?: string;
        receivedAtUtc?: string;
        reason?: string;
        deduplicated?: boolean;
        error?: { message?: string };
      };

      if (!res.ok) {
        showTimedFeedback({
          tone: "REJECTED",
          title: res.status === 403 ? "Kiosk access blocked" : "Punch not recorded",
          message:
            body.error?.message ?? "Please check your credentials and try again.",
        });
        return;
      }

      if (body.punchStatus === "NEEDS_REVIEW") {
        showTimedFeedback({
          tone: "NEEDS_REVIEW",
          title: "Needs review",
          message: body.reason ?? "Saved for manager review.",
          employeeName: body.employeeDisplayName,
          direction: body.direction,
          capturedAtUtc: body.capturedAtUtc,
          receivedAtUtc: body.receivedAtUtc,
        });
      } else {
        showTimedFeedback({
          tone: "RECORDED",
          title: body.deduplicated
            ? "Already recorded"
            : direction === "CLOCK_IN"
              ? "Clocked in"
              : "Clocked out",
          message: body.reason ?? "Punch recorded.",
          employeeName: body.employeeDisplayName,
          direction: body.direction,
          capturedAtUtc: body.capturedAtUtc,
          receivedAtUtc: body.receivedAtUtc,
        });
      }
    } catch {
      await saveOffline("Network unavailable during punch.");
    } finally {
      setBusy(false);
    }
  }

  const pendingCount = outbox.filter((o) => o.status === "SAVED_LOCAL").length;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--rail-bg)] text-[var(--text-primary)]">
      {/* Top Kiosk Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rail-border)] bg-[var(--surface)] px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent)] text-xs font-bold text-white">
            SO
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {paired ? paired.device.workplaceName : "Shared Branch Kiosk"}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] tnum">
              {paired
                ? `${paired.device.label} (${paired.device.deviceCode})`
                : "Pair this screen to one branch to start"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span
            data-testid="kiosk-network-status"
            className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-1 font-semibold ${
              isOnline
                ? "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]"
                : "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isOnline ? "bg-[var(--color-ok-dot)]" : "bg-[var(--color-warn-dot)]"
              }`}
            />
            {isOnline ? "Online" : "Offline mode"}
          </span>

          {paired && (
            <button
              type="button"
              disabled={syncing || pendingCount === 0}
              onClick={() => void syncQueue()}
              className="rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
            >
              {syncing
                ? "Syncing…"
                : pendingCount > 0
                  ? `Sync now (${pendingCount})`
                  : "All synced"}
            </button>
          )}

          <Link
            href="/kiosk/admin"
            className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-low)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]"
          >
            Admin
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 px-4 py-8">
        {!paired ? (
          <section className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text-primary)]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
              Device setup
            </p>
            <h1 className="mt-1 text-xl font-semibold tracking-[-0.02em]">
              Pair branch kiosk
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Enter the 8-character pairing code from <strong>Kiosk Admin</strong>.
            </p>
            <form onSubmit={(e) => void handlePair(e)} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="pairing-code"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Pairing code
                </label>
                <input
                  id="pairing-code"
                  type="text"
                  required
                  placeholder="ABCD-EFGH"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value)}
                  className="mt-1 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-low)] px-3 py-3 text-center font-mono text-lg tracking-widest uppercase focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              {pairError && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-control)] border border-[var(--color-err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-text)]"
                >
                  {pairError}
                </div>
              )}
              <button
                type="submit"
                disabled={pairingBusy}
                className="w-full min-h-[48px] rounded-[var(--radius-control)] bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {pairingBusy ? "Pairing…" : "Pair kiosk"}
              </button>
            </form>
          </section>
        ) : feedback ? (
          /* Ephemeral receipt confirmation — auto-resets to neutral screen in 4 seconds */
          <section
            role="status"
            data-testid={`kiosk-feedback-${feedback.tone.toLowerCase()}`}
            className={`rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] border-l-[4px] p-7 text-center ${
              feedback.tone === "RECORDED"
                ? "border-l-[var(--color-ok-dot)]"
                : feedback.tone === "SAVED_LOCAL"
                  ? "border-l-[var(--color-info-dot)]"
                  : feedback.tone === "NEEDS_REVIEW"
                    ? "border-l-[var(--color-warn-dot)]"
                    : "border-l-[var(--color-err-dot)]"
            }`}
          >
            <p className="text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {feedback.title}
            </p>
            {feedback.employeeName && (
              <p className="mt-1 text-lg font-semibold text-[var(--color-teal-ink)]">
                {feedback.employeeName}
              </p>
            )}
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              {feedback.message}
            </p>
            {feedback.capturedAtUtc && (
              <p className="mt-4 border-t border-dashed border-[var(--border-strong)] pt-3 text-xs text-[var(--text-muted)] tnum">
                Captured:{" "}
                {new Date(feedback.capturedAtUtc).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
                {feedback.receivedAtUtc
                  ? ` · Server received: ${new Date(feedback.receivedAtUtc).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
                  : ""}
              </p>
            )}
            <button
              type="button"
              onClick={resetToNeutral}
              className="mt-5 min-h-[44px] rounded-[var(--radius-control)] bg-[var(--text-primary)] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90"
            >
              Next employee ({countdown}s)
            </button>
          </section>
        ) : (
          /* Neutral Ready Screen — zero previous employee info shown */
          <section className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text-primary)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-xl font-semibold tracking-[-0.02em]">
                Check in or out
              </h1>
              <div className="flex rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setMode("PIN");
                    setSecret("");
                  }}
                  className={`rounded-[4px] px-3 py-1 transition-colors ${
                    mode === "PIN"
                      ? "bg-[var(--surface)] text-[var(--text-primary)] border border-[var(--border)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("BADGE");
                    setSecret("");
                  }}
                  className={`rounded-[4px] px-3 py-1 transition-colors ${
                    mode === "BADGE"
                      ? "bg-[var(--surface)] text-[var(--text-primary)] border border-[var(--border)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  Badge
                </button>
              </div>
            </div>

            {mode === "PIN" ? (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="kiosk-emp-code"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Employee ID
                  </label>
                  <input
                    id="kiosk-emp-code"
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. BL-001"
                    value={employeeCode}
                    onChange={(e) => setEmployeeCode(e.target.value)}
                    className="mt-1 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-low)] px-3 py-2.5 text-base font-mono uppercase focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="kiosk-pin"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    4–6 digit PIN
                  </label>
                  <input
                    id="kiosk-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    placeholder="••••"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value.replace(/\D/g, ""))}
                    className="mt-1 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-low)] px-3 py-2.5 text-center font-mono text-xl tracking-[0.4em] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="kiosk-badge"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Badge / QR code
                </label>
                <input
                  id="kiosk-badge"
                  type="password"
                  autoComplete="off"
                  placeholder="Scan or type badge code"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  className="mt-1 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-low)] px-3 py-3 text-base font-mono focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void submitPunch("CLOCK_IN")}
                className="min-h-[54px] rounded-[var(--radius-control)] bg-[var(--accent)] px-4 py-3 text-base font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Clock in
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void submitPunch("CLOCK_OUT")}
                className="min-h-[54px] rounded-[var(--radius-control)] bg-[var(--text-primary)] px-4 py-3 text-base font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                Clock out
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleUnpair}
                className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Unpair this screen
              </button>
            </div>
          </section>
        )}

        {/* Offline Queue Status (no employee names or PINs exposed!) */}
        {outbox.length > 0 && (
          <section
            data-testid="kiosk-outbox"
            className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="font-semibold text-[var(--text-primary)]">
                Offline sync queue ({outbox.length})
              </h2>
              <span className="text-[var(--text-muted)] tnum">
                {pendingCount} waiting to sync
              </span>
            </div>
            <ul className="mt-2.5 divide-y divide-[var(--border)]">
              {outbox.slice(0, 6).map((item) => (
                <li
                  key={item.clientEventId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <div>
                    <p className="font-semibold text-[var(--text-primary)] tnum">
                      {item.direction === "CLOCK_IN" ? "Clock in" : "Clock out"} ·{" "}
                      {new Date(item.capturedAtUtc).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] tnum">
                      {item.receivedAtUtc
                        ? `Received ${new Date(item.receivedAtUtc).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
                        : "Stored securely in browser IndexedDB"}
                    </p>
                  </div>
                  <span
                    className={`rounded-[var(--radius-control)] border px-2 py-0.5 text-[11px] font-semibold ${
                      item.status === "SYNCED"
                        ? "bg-[var(--ok-bg)] text-[var(--ok-text)] border-[var(--color-ok-border)]"
                        : item.status === "SAVED_LOCAL"
                          ? "bg-[var(--info-bg)] text-[var(--info-text)] border-[var(--color-info-border)]"
                          : item.status === "NEEDS_REVIEW"
                            ? "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--color-warn-border)]"
                            : "bg-[var(--err-bg)] text-[var(--err-text)] border-[var(--color-err-border)]"
                    }`}
                  >
                    {item.status === "SAVED_LOCAL"
                      ? "Saved on this device"
                      : item.status === "SYNCED"
                        ? "Synced"
                        : item.status === "NEEDS_REVIEW"
                          ? "Needs review"
                          : "Rejected"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
