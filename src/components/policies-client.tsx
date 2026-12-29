"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface PolicyRow {
  id: string;
  domain: string;
  scopeType: string;
  scopeId: string | null;
  name: string;
  version: number;
  status: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  rules: Record<string, unknown>;
}

interface PreviewResult {
  date: string;
  resolved: Record<string, unknown>;
  sources: Record<
    string,
    {
      scopeType: string;
      policyName: string;
      version: number | null;
      effectiveFrom: string | null;
    }
  >;
}

export function PoliciesClient({
  policies,
  workplaces,
  departments,
  employees,
  canWrite,
  canPublish,
}: {
  policies: PolicyRow[];
  workplaces: Array<{ id: string; code: string; name: string }>;
  departments: Array<{ id: string; code: string; name: string }>;
  employees: Array<{ id: string; employeeCode: string; fullName: string }>;
  canWrite: boolean;
  canPublish: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [scopeType, setScopeType] = useState("ORGANIZATION");
  const [scopeId, setScopeId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("2026-12-01");
  const [effectiveTo, setEffectiveTo] = useState("");
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState("10");
  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState("");
  const [breakHandlingMode, setBreakHandlingMode] = useState("");
  const [fixedBreakMinutes, setFixedBreakMinutes] = useState("");
  const [allowRemote, setAllowRemote] = useState<"inherit" | "true" | "false">("inherit");
  const [permittedMethods, setPermittedMethods] = useState<string[]>([]);
  const [supersedePrior, setSupersedePrior] = useState(false);

  const [previewDate, setPreviewDate] = useState("2026-12-29");
  const [previewEmpId, setPreviewEmpId] = useState(employees[0]?.id ?? "");
  const [previewWpId, setPreviewWpId] = useState("");
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreateDraft(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const rules: Record<string, unknown> = {};
      if (gracePeriodMinutes.trim()) {
        rules.gracePeriodMinutes = Number(gracePeriodMinutes);
      }
      if (geofenceRadiusMeters.trim()) {
        rules.geofenceRadiusMeters = Number(geofenceRadiusMeters);
      }
      if (breakHandlingMode) {
        rules.breakHandlingMode = breakHandlingMode;
      }
      if (fixedBreakMinutes.trim()) {
        rules.fixedBreakMinutes = Number(fixedBreakMinutes);
      }
      if (allowRemote !== "inherit") {
        rules.allowRemoteAttendance = allowRemote === "true";
      }
      if (permittedMethods.length > 0) {
        rules.permittedAttendanceMethods = permittedMethods;
      }

      const res = await fetch("/api/v1/policies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          domain: "ATTENDANCE",
          scopeType,
          scopeId: scopeType === "ORGANIZATION" ? null : scopeId || null,
          name: name.trim(),
          effectiveFrom,
          effectiveTo: effectiveTo || null,
          rules,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to create draft.");
        return;
      }
      setName("");
      setMessage("Draft policy version created.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish(id: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/policies/${id}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ supersedePrior }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to publish policy.");
        return;
      }
      setMessage("Policy version published.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/policies/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          domain: "ATTENDANCE",
          date: previewDate,
          employeeId: previewEmpId || null,
          workplaceId: previewWpId || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as PreviewResult & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to resolve policy preview.");
        return;
      }
      setPreviewResult(body);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Effective-Dated Policies
        </h1>
        <p className="text-sm text-slate-600">
          Draft and publish typed rules across scopes. Precedence:
          SHIFT_ASSIGNMENT → EMPLOYEE → DEPARTMENT → WORKPLACE → ORGANIZATION.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md bg-[var(--ok-bg)] px-3 py-2 text-sm text-[var(--ok-text)]">
          {message}
        </div>
      )}

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">
          Policy Resolution Preview
        </h2>
        <form
          onSubmit={(e) => void handlePreview(e)}
          className="flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Date
            </label>
            <input
              type="date"
              required
              aria-label="Preview date"
              value={previewDate}
              onChange={(e) => setPreviewDate(e.target.value)}
              className="mt-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Employee
            </label>
            <select
              aria-label="Preview employee"
              value={previewEmpId}
              onChange={(e) => setPreviewEmpId(e.target.value)}
              className="mt-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">(Org default only)</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} ({emp.employeeCode})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Workplace override (optional)
            </label>
            <select
              aria-label="Preview workplace"
              value={previewWpId}
              onChange={(e) => setPreviewWpId(e.target.value)}
              className="mt-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">(Use employee&apos;s primary branch)</option>
              {workplaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
          >
            Resolve policy
          </button>
        </form>

        {previewResult && (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Setting</th>
                  <th className="px-3 py-2">Resolved Value</th>
                  <th className="px-3 py-2">Source Scope</th>
                  <th className="px-3 py-2">Policy / Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Object.entries(previewResult.resolved).map(([key, val]) => {
                  const src = previewResult.sources[key];
                  return (
                    <tr key={key}>
                      <td className="px-3 py-1.5 font-mono">{key}</td>
                      <td className="px-3 py-1.5 font-mono font-medium">
                        {JSON.stringify(val)}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-slate-700">
                        {src?.scopeType ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 text-slate-600">
                        {src?.policyName}
                        {src?.version ? ` (v${src.version})` : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canWrite && (
        <form
          onSubmit={(e) => void handleCreateDraft(e)}
          className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Create draft policy version
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              required
              aria-label="Policy name"
              placeholder="Policy name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Policy scope"
              value={scopeType}
              onChange={(e) => {
                setScopeType(e.target.value);
                setScopeId("");
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="ORGANIZATION">Organization Default</option>
              <option value="WORKPLACE">Workplace / Branch</option>
              <option value="DEPARTMENT">Department / Team</option>
              <option value="EMPLOYEE">Employee Override</option>
            </select>
            {scopeType === "WORKPLACE" && (
              <select
                required
                aria-label="Target workplace"
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">Select workplace...</option>
                {workplaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            )}
            {scopeType === "DEPARTMENT" && (
              <select
                required
                aria-label="Target department"
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            )}
            {scopeType === "EMPLOYEE" && (
              <select
                required
                aria-label="Target employee"
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">Select employee...</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
              </select>
            )}

            <input
              type="date"
              required
              aria-label="Effective from"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="date"
              aria-label="Effective to"
              value={effectiveTo}
              onChange={(e) => setEffectiveTo(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              min={0}
              max={180}
              aria-label="Grace period minutes"
              placeholder="Grace minutes (e.g. 10)"
              value={gracePeriodMinutes}
              onChange={(e) => setGracePeriodMinutes(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              min={10}
              max={5000}
              aria-label="Geofence radius override"
              placeholder="Radius override (m)"
              value={geofenceRadiusMeters}
              onChange={(e) => setGeofenceRadiusMeters(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Break handling mode"
              value={breakHandlingMode}
              onChange={(e) => setBreakHandlingMode(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">Break mode (inherit)</option>
              <option value="FIXED_DEDUCTION">Fixed Lunch Deduction</option>
              <option value="ACTUAL_PUNCHES">Actual Break Punches</option>
              <option value="GREATER_OF_FIXED_OR_ACTUAL">
                Greater of Fixed or Actual
              </option>
            </select>
            <input
              type="number"
              min={0}
              max={240}
              aria-label="Fixed break minutes"
              placeholder="Fixed break (min)"
              value={fixedBreakMinutes}
              onChange={(e) => setFixedBreakMinutes(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Remote attendance rule"
              value={allowRemote}
              onChange={(e) =>
                setAllowRemote(e.target.value as "inherit" | "true" | "false")
              }
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="inherit">Remote (inherit)</option>
              <option value="true">Allow remote</option>
              <option value="false">Disallow remote</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <span className="font-medium">Attendance methods (optional):</span>
            {(["GEOFENCE", "KIOSK", "REMOTE", "FIELD_VISIT"] as const).map((m) => (
              <label key={m} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={permittedMethods.includes(m)}
                  onChange={() =>
                    setPermittedMethods((prev) =>
                      prev.includes(m)
                        ? prev.filter((x) => x !== m)
                        : [...prev, m],
                    )
                  }
                />
                {m}
              </label>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Save draft
            </button>
          </div>
        </form>
      )}

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Policy Versions (Draft &amp; Published History)
          </h2>
          {canPublish && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={supersedePrior}
                onChange={(e) => setSupersedePrior(e.target.checked)}
              />
              Supersede earlier open-ended version when publishing future dates
            </label>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Name / Ver</th>
                <th className="px-3 py-2">Scope</th>
                <th className="px-3 py-2">Effective Window</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Rules</th>
                <th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {policies.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-3 py-6 text-center text-slate-500"
                  >
                    No policy versions yet (platform defaults apply).
                  </td>
                </tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2">
                      <span className="font-medium text-slate-900">
                        {p.name}
                      </span>{" "}
                      <span className="font-mono text-slate-500">
                        v{p.version}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      {p.domain} / {p.scopeType}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-600">
                      {p.effectiveFrom} → {p.effectiveTo ?? "open"}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          p.status === "PUBLISHED"
                            ? "rounded-full bg-[var(--ok-bg)] px-2 py-0.5 text-[var(--ok-text)]"
                            : "rounded-full bg-amber-100 px-2 py-0.5 text-amber-800"
                        }
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2 font-mono text-slate-600">
                      {JSON.stringify(p.rules)}
                    </td>
                    <td className="px-3 py-2">
                      {p.status === "DRAFT" && canPublish ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePublish(p.id)}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Publish
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
