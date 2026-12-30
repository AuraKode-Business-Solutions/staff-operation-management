"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

interface DeviceRow {
  id: string;
  deviceCode: string;
  label: string;
  status: "CONNECTED" | "DISCONNECTED" | "REVOKED";
  workplaceName: string;
  pairedAt: string | null;
  lastHeartbeatAt: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
  revokedReason: string | null;
}

interface CredRow {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  hasPin: boolean;
  badgeLast4: string | null;
  failedAttempts: number;
  lockedUntil: string | null;
  isActive: boolean;
}

interface PosConfig {
  deviceMappings: Array<{
    id: string;
    provider: string;
    externalDeviceId: string;
    workplaceName: string;
    deviceLabel: string | null;
    isActive: boolean;
  }>;
  employeeMappings: Array<{
    id: string;
    provider: string;
    externalEmployeeId: string;
    employeeCode: string;
    employeeName: string;
  }>;
  recentEvents: Array<{
    id: string;
    provider: string;
    externalEventId: string;
    externalDeviceId: string;
    externalEmployeeId: string;
    direction: "CLOCK_IN" | "CLOCK_OUT";
    capturedAtUtc: string;
    receivedAtUtc: string;
    status: string;
    errorReason: string | null;
  }>;
}

export function KioskAdminClient(props: {
  kioskEnabled: boolean;
  devices: DeviceRow[];
  credentials: CredRow[];
  workplaces: Array<{ id: string; name: string; code: string }>;
  employees: Array<{ id: string; employeeCode: string; fullName: string }>;
  posConfig: PosConfig;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"devices" | "creds" | "pos">("devices");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [issuedCode, setIssuedCode] = useState<{ label: string; code: string } | null>(null);
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Register kiosk form
  const [workplaceId, setWorkplaceId] = useState(props.workplaces[0]?.id ?? "");
  const [deviceCode, setDeviceCode] = useState("");
  const [deviceLabel, setDeviceLabel] = useState("");

  // Credential form
  const [credEmpId, setCredEmpId] = useState(props.employees[0]?.id ?? "");
  const [credPin, setCredPin] = useState("");
  const [credBadge, setCredBadge] = useState("");

  // POS mapping + simulator state
  const [posExtDevice, setPosExtDevice] = useState("");
  const [posWpId, setPosWpId] = useState(props.workplaces[0]?.id ?? "");
  const [posIssuedKey, setPosIssuedKey] = useState<string | null>(null);
  const [posExtEmp, setPosExtEmp] = useState("");
  const [posEmpId, setPosEmpId] = useState(props.employees[0]?.id ?? "");
  const [simKey, setSimKey] = useState("");
  const [simRegister, setSimRegister] = useState(
    props.posConfig.deviceMappings[0]?.externalDeviceId ?? "POS-ROAST-01",
  );
  const [simStaff, setSimStaff] = useState(
    props.posConfig.employeeMappings[0]?.externalEmployeeId ?? "POS-EMP-101",
  );
  const [simAction, setSimAction] = useState<"SHIFT_START" | "SHIFT_END">("SHIFT_START");
  const [simEventId, setSimEventId] = useState(`SIM-${Date.now()}`);

  async function handleCreateDevice(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/v1/kiosk/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workplaceId, deviceCode, label: deviceLabel }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      pairingCode?: string;
      device?: { label: string };
      error?: { message?: string };
    };
    if (!res.ok) {
      setError(body.error?.message ?? "Could not register kiosk.");
      return;
    }
    if (body.pairingCode) {
      setIssuedCode({ label: body.device?.label ?? deviceLabel, code: body.pairingCode });
    }
    setDeviceCode("");
    setDeviceLabel("");
    setNotice("Kiosk registered. Use the one-time pairing code below on the kiosk screen.");
    router.refresh();
  }

  async function handleReissue(id: string, label: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/kiosk/devices/${id}/reissue`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as {
        pairingCode?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not reissue pairing code.");
        return;
      }
      if (body.pairingCode) setIssuedCode({ label, code: body.pairingCode });
      setNotice(`Issued a new pairing code for ${label}.`);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(id: string) {
    const reason = (revokeReasons[id] ?? "").trim();
    if (reason.length < 2) {
      setError("Enter a brief reason before revoking this kiosk.");
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/kiosk/devices/${id}/revoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not revoke kiosk.");
        return;
      }
      setNotice("Kiosk revoked. New punches are blocked; offline events will route to review.");
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveCredential(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/v1/kiosk/credentials", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: credEmpId,
        ...(credPin.trim() ? { pin: credPin.trim() } : {}),
        ...(credBadge.trim() ? { badgeCode: credBadge.trim() } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    if (!res.ok) {
      setError(body.error?.message ?? "Could not update credential.");
      return;
    }
    setCredPin("");
    setCredBadge("");
    setNotice("Kiosk credential saved securely (PIN hashed with scrypt, badge hashed with SHA-256).");
    router.refresh();
  }

  async function handleCreatePosDevice(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/pos/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        externalDeviceId: posExtDevice,
        workplaceId: posWpId,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      apiKey?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      setError(body.error?.message ?? "Could not save POS register mapping.");
      return;
    }
    if (body.apiKey) {
      setPosIssuedKey(body.apiKey);
      setSimKey(body.apiKey);
    }
    setPosExtDevice("");
    setNotice("POS register mapped and sandbox API key issued.");
    router.refresh();
  }

  async function handleCreatePosEmployee(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/pos/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "employee",
        externalEmployeeId: posExtEmp,
        employeeId: posEmpId,
      }),
    });
    if (!res.ok) {
      setError("Could not save POS employee mapping.");
      return;
    }
    setPosExtEmp("");
    setNotice("POS employee mapping saved.");
    router.refresh();
  }

  async function handleSimulatePos(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/v1/integrations/pos/events", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-pos-api-key": simKey.trim(),
      },
      body: JSON.stringify({
        events: [
          {
            eventId: simEventId.trim(),
            registerId: simRegister.trim(),
            staffCode: simStaff.trim(),
            action: simAction,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      results?: Array<{ status: string; reason: string }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      setError(body.error?.message ?? "POS simulation failed.");
      return;
    }
    const r = body.results?.[0];
    setNotice(`POS simulator result: ${r?.status ?? "OK"} — ${r?.reason ?? ""}`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
            Shared devices &amp; integrations
          </p>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
            Kiosk &amp; POS Setup
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Pair shared branch kiosks, manage staff PINs/badges, and test the sandbox POS adapter.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/help#kiosk"
            className="inline-flex min-h-[38px] items-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
          >
            How to use
          </Link>
          <Link
            href="/kiosk"
            className="inline-flex min-h-[38px] items-center rounded-[var(--radius-control)] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Open kiosk screen
          </Link>
        </div>
      </div>

      {!props.kioskEnabled && (
        <div className="rounded-xl border border-warn-dot/30 bg-warn-bg px-4 py-3 text-sm text-warn-text">
          The Kiosk module is currently disabled in Settings.
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-err-dot/30 bg-err-bg px-4 py-3 text-sm text-err-text">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-ok-dot/30 bg-ok-bg px-4 py-3 text-sm text-ok-text">
          {notice}
        </div>
      )}
      {issuedCode && (
        <div className="rounded-xl border border-info-dot/30 bg-info-bg p-4 text-sm text-info-text">
          <p className="font-semibold">
            One-time pairing code for {issuedCode.label} (shown once):
          </p>
          <p
            data-testid="issued-pairing-code"
            className="mt-1 font-mono text-2xl font-bold tracking-widest"
          >
            {issuedCode.code}
          </p>
          <p className="mt-1 text-xs">
            Enter this code on{" "}
            <Link href="/kiosk" className="underline font-semibold">
              /kiosk
            </Link>{" "}
            within 24 hours.
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 rounded-lg border border-outline-soft bg-white p-1 w-fit">
        {[
          { id: "devices" as const, label: "Kiosk devices" },
          { id: "creds" as const, label: "PINs & badges" },
          { id: "pos" as const, label: "POS adapter (sandbox)" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              tab === t.id ? "bg-[var(--accent-soft)] text-brand-primary" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "devices" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Pair a new kiosk
            </h2>
            <form onSubmit={(e) => void handleCreateDevice(e)} className="mt-3 space-y-3">
              <select
                value={workplaceId}
                onChange={(e) => setWorkplaceId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {props.workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Device code (e.g. ROAST-02)"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
              />
              <input
                type="text"
                required
                placeholder="Label (e.g. Front Counter Tablet)"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={!props.kioskEnabled}
                className="w-full rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Register & generate code
              </button>
            </form>
          </section>

          <section className="lg:col-span-2 space-y-3">
            {props.devices.length === 0 ? (
              <div className="rounded-xl border border-outline-soft bg-white p-6 text-sm text-slate-600">
                No kiosks registered yet.
              </div>
            ) : (
              props.devices.map((d) => (
                <article
                  key={d.id}
                  data-testid={`kiosk-device-${d.deviceCode}`}
                  className="rounded-xl border border-outline-soft bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {d.label}{" "}
                        <span className="font-mono text-xs text-slate-500">
                          ({d.deviceCode})
                        </span>
                      </p>
                      <p className="text-xs text-slate-600">{d.workplaceName}</p>
                    </div>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${
                        d.status === "CONNECTED"
                          ? "border-ok-dot/25 bg-ok-bg text-ok-text"
                          : d.status === "REVOKED"
                            ? "border-err-dot/25 bg-err-bg text-err-text"
                            : "border-warn-dot/25 bg-warn-bg text-warn-text"
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>

                  {d.revokedReason && (
                    <p className="mt-1.5 text-xs text-err-text">
                      Revoked: {d.revokedReason}
                      {d.revokedByName ? ` (${d.revokedByName})` : ""}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => void handleReissue(d.id, d.label)}
                      className="rounded-lg border border-outline-soft px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-surface-container"
                    >
                      New pairing code
                    </button>
                    {d.status !== "REVOKED" && (
                      <>
                        <input
                          type="text"
                          placeholder="Reason to revoke"
                          value={revokeReasons[d.id] ?? ""}
                          onChange={(e) =>
                            setRevokeReasons((p) => ({ ...p, [d.id]: e.target.value }))
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === d.id}
                          onClick={() => void handleRevoke(d.id)}
                          className="rounded-lg border border-err-dot/30 bg-err-bg px-2.5 py-1.5 text-xs font-semibold text-err-text"
                        >
                          Revoke kiosk
                        </button>
                      </>
                    )}
                  </div>
                </article>
              ))
            )}
          </section>
        </div>
      )}

      {tab === "creds" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Set employee PIN or badge
            </h2>
            <form onSubmit={(e) => void handleSaveCredential(e)} className="mt-3 space-y-3">
              <select
                value={credEmpId}
                onChange={(e) => setCredEmpId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {props.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
              </select>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="New 4–6 digit PIN (leave blank to keep)"
                value={credPin}
                onChange={(e) => setCredPin(e.target.value.replace(/\D/g, ""))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
              <input
                type="text"
                placeholder="Badge / QR code (leave blank to keep)"
                value={credBadge}
                onChange={(e) => setCredBadge(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
              <button
                type="submit"
                className="w-full rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
              >
                Save credential
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Assigned credentials
            </h2>
            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {props.credentials.map((c) => (
                <li key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {c.employeeName} ({c.employeeCode})
                    </p>
                    <p className="text-slate-500">
                      PIN: {c.hasPin ? "Set" : "None"} · Badge:{" "}
                      {c.badgeLast4 ?? "None"}
                    </p>
                  </div>
                  {c.lockedUntil && new Date(c.lockedUntil).getTime() > Date.now() ? (
                    <span className="rounded-md bg-err-bg px-2 py-0.5 font-semibold text-err-text">
                      Locked
                    </span>
                  ) : (
                    <span className="rounded-md bg-ok-bg px-2 py-0.5 font-semibold text-ok-text">
                      Active
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab === "pos" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                POS mappings (Sandbox)
              </h2>
              <form onSubmit={(e) => void handleCreatePosDevice(e)} className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Map POS register</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Register ID (e.g. POS-01)"
                    value={posExtDevice}
                    onChange={(e) => setPosExtDevice(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                  <select
                    value={posWpId}
                    onChange={(e) => setPosWpId(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {props.workplaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Save register & issue API key
                </button>
              </form>

              {posIssuedKey && (
                <div className="rounded-lg bg-info-bg p-3 text-xs text-info-text">
                  <p className="font-semibold">Sandbox API key (shown once):</p>
                  <p className="mt-1 font-mono break-all">{posIssuedKey}</p>
                </div>
              )}

              <form onSubmit={(e) => void handleCreatePosEmployee(e)} className="space-y-2 border-t border-slate-100 pt-3">
                <p className="text-xs font-semibold text-slate-700">Map POS staff code</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="POS staff ID (e.g. POS-EMP-103)"
                    value={posExtEmp}
                    onChange={(e) => setPosExtEmp(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                  <select
                    value={posEmpId}
                    onChange={(e) => setPosEmpId(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {props.employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Save staff mapping
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                POS event simulator
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                No live vendor hardware connected — test the adapter contract safely here.
              </p>
              <form onSubmit={(e) => void handleSimulatePos(e)} className="mt-3 space-y-2.5">
                <input
                  type="password"
                  required
                  placeholder="Sandbox x-pos-api-key"
                  value={simKey}
                  onChange={(e) => setSimKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Event ID"
                    value={simEventId}
                    onChange={(e) => setSimEventId(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                  <select
                    value={simAction}
                    onChange={(e) =>
                      setSimAction(e.target.value as "SHIFT_START" | "SHIFT_END")
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    <option value="SHIFT_START">SHIFT_START (Clock in)</option>
                    <option value="SHIFT_END">SHIFT_END (Clock out)</option>
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Register ID"
                    value={simRegister}
                    onChange={(e) => setSimRegister(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="text"
                    required
                    placeholder="POS staff code"
                    value={simStaff}
                    onChange={(e) => setSimStaff(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-brand-primary px-4 py-2 text-xs font-semibold text-white"
                >
                  Send simulated POS event
                </button>
              </form>
            </section>
          </div>

          <section className="rounded-xl border border-outline-soft bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Recent POS sync events
            </h2>
            {props.posConfig.recentEvents.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No POS events received yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-outline-soft text-slate-500">
                      <th className="py-2 pr-3 font-medium">Event ID</th>
                      <th className="py-2 pr-3 font-medium">Register / Staff</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {props.posConfig.recentEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 pr-3 font-mono">{ev.externalEventId}</td>
                        <td className="py-2 pr-3">
                          {ev.externalDeviceId} / {ev.externalEmployeeId} ({ev.direction})
                        </td>
                        <td className="py-2 pr-3 font-semibold">{ev.status}</td>
                        <td className="py-2 text-slate-600">{ev.errorReason ?? "Recorded"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
