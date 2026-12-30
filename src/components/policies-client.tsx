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

const SCOPE_LABELS: Record<string, string> = {
  ORGANIZATION: "Business default",
  WORKPLACE: "Location override",
  DEPARTMENT: "Team override",
  EMPLOYEE: "Person override",
  SHIFT_ASSIGNMENT: "Shift rule",
  BUILT_IN_DEFAULT: "Built-in default",
};

const FIELD_LABELS: Record<string, string> = {
  gracePeriodMinutes: "Late arrival allowance (min)",
  earlyGraceMinutes: "Early leave allowance (min)",
  breakHandlingMode: "Lunch / break rule",
  fixedBreakMinutes: "Fixed lunch break (min)",
  minimumFullDayMinutes: "Full-day target (min)",
  overtimeThresholdMinutes: "Overtime starts after (min)",
  geofenceRadiusMeters: "Check-in area radius (m)",
  maxAcceptableAccuracyMeters: "Max GPS uncertainty (m)",
  permittedAttendanceMethods: "Clock-in methods",
  allowRemoteAttendance: "Remote check-in",
};

const BREAK_LABELS: Record<string, string> = {
  FIXED_DEDUCTION: "Fixed lunch deduction",
  ACTUAL_PUNCHES: "Actual break punches",
  GREATER_OF_FIXED_OR_ACTUAL: "Whichever is longer",
};

const METHOD_LABELS: Record<string, string> = {
  GEOFENCE: "Phone location (GPS)",
  KIOSK: "Counter tablet (Kiosk)",
  REMOTE: "Remote / work from home",
  FIELD_VISIT: "Customer site visit",
};

function formatRuleValue(key: string, value: unknown): string {
  if (value === undefined || value === null) return "—";
  if (key === "breakHandlingMode" && typeof value === "string") {
    return BREAK_LABELS[value] ?? value;
  }
  if (key === "permittedAttendanceMethods" && Array.isArray(value)) {
    return value.map((v) => METHOD_LABELS[String(v)] ?? String(v)).join(", ");
  }
  if (typeof value === "boolean") {
    return value ? "Allowed" : "Not allowed";
  }
  return String(value);
}

function dayBefore(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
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
  const [showEditor, setShowEditor] = useState(false);
  const [basePolicy, setBasePolicy] = useState<PolicyRow | null>(null);

  const [name, setName] = useState("");
  const [scopeType, setScopeType] = useState("ORGANIZATION");
  const [scopeId, setScopeId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("2026-12-29");
  const [effectiveTo, setEffectiveTo] = useState("");

  // Loaded typed rule fields (preserves existing values when editing a published rule!)
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState("10");
  const [earlyGraceMinutes, setEarlyGraceMinutes] = useState("10");
  const [breakHandlingMode, setBreakHandlingMode] = useState("");
  const [fixedBreakMinutes, setFixedBreakMinutes] = useState("");
  const [minimumFullDayMinutes, setMinimumFullDayMinutes] = useState("");
  const [overtimeThresholdMinutes, setOvertimeThresholdMinutes] = useState("");
  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState("");
  const [maxAcceptableAccuracyMeters, setMaxAcceptableAccuracyMeters] = useState("");
  const [allowRemote, setAllowRemote] = useState<"inherit" | "true" | "false">("inherit");
  const [permittedMethods, setPermittedMethods] = useState<string[]>([]);
  const [supersedePrior, setSupersedePrior] = useState(false);
  const [resetUnspecified, setResetUnspecified] = useState(false);

  const [previewDate, setPreviewDate] = useState("2026-12-29");
  const [previewEmpId, setPreviewEmpId] = useState(employees[0]?.id ?? "");
  const [previewWpId, setPreviewWpId] = useState("");
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Active published org-default policy for the plain-language summary card
  const activeOrgDefault = policies.find(
    (p) =>
      p.domain === "ATTENDANCE" &&
      p.scopeType === "ORGANIZATION" &&
      p.status === "PUBLISHED" &&
      p.effectiveTo === null,
  );

  function loadPolicyIntoEditor(policy: PolicyRow) {
    const r = policy.rules;
    setBasePolicy(policy);
    setName(`${policy.name} (updated)`);
    setScopeType(policy.scopeType);
    setScopeId(policy.scopeId ?? "");
    setEffectiveFrom("2027-01-01");
    setEffectiveTo("");
    setGracePeriodMinutes(
      r.gracePeriodMinutes !== undefined ? String(r.gracePeriodMinutes) : "",
    );
    setEarlyGraceMinutes(
      r.earlyGraceMinutes !== undefined ? String(r.earlyGraceMinutes) : "",
    );
    setBreakHandlingMode(
      typeof r.breakHandlingMode === "string" ? r.breakHandlingMode : "",
    );
    setFixedBreakMinutes(
      r.fixedBreakMinutes !== undefined ? String(r.fixedBreakMinutes) : "",
    );
    setMinimumFullDayMinutes(
      r.minimumFullDayMinutes !== undefined
        ? String(r.minimumFullDayMinutes)
        : "",
    );
    setOvertimeThresholdMinutes(
      r.overtimeThresholdMinutes !== undefined
        ? String(r.overtimeThresholdMinutes)
        : "",
    );
    setGeofenceRadiusMeters(
      r.geofenceRadiusMeters !== undefined ? String(r.geofenceRadiusMeters) : "",
    );
    setMaxAcceptableAccuracyMeters(
      r.maxAcceptableAccuracyMeters !== undefined
        ? String(r.maxAcceptableAccuracyMeters)
        : "",
    );
    setAllowRemote(
      r.allowRemoteAttendance === true
        ? "true"
        : r.allowRemoteAttendance === false
          ? "false"
          : "inherit",
    );
    setPermittedMethods(
      Array.isArray(r.permittedAttendanceMethods)
        ? r.permittedAttendanceMethods.map(String)
        : [],
    );
    setSupersedePrior(policy.status === "PUBLISHED" && policy.effectiveTo === null);
    setResetUnspecified(false);
    setShowEditor(true);
    setError(null);
    setMessage(null);
  }

  function startNewRule() {
    setBasePolicy(null);
    setName("");
    setScopeType("ORGANIZATION");
    setScopeId("");
    setEffectiveFrom("2026-12-29");
    setEffectiveTo("");
    setGracePeriodMinutes("10");
    setEarlyGraceMinutes("");
    setBreakHandlingMode("");
    setFixedBreakMinutes("");
    setMinimumFullDayMinutes("");
    setOvertimeThresholdMinutes("");
    setGeofenceRadiusMeters("");
    setMaxAcceptableAccuracyMeters("");
    setAllowRemote("inherit");
    setPermittedMethods([]);
    setSupersedePrior(false);
    setResetUnspecified(false);
    setShowEditor(true);
    setError(null);
    setMessage(null);
  }

  function buildDraftRulesObject(): Record<string, unknown> {
    const rules: Record<string, unknown> = {};
    if (gracePeriodMinutes.trim() !== "")
      rules.gracePeriodMinutes = Number(gracePeriodMinutes);
    if (earlyGraceMinutes.trim() !== "")
      rules.earlyGraceMinutes = Number(earlyGraceMinutes);
    if (breakHandlingMode) rules.breakHandlingMode = breakHandlingMode;
    if (fixedBreakMinutes.trim() !== "")
      rules.fixedBreakMinutes = Number(fixedBreakMinutes);
    if (minimumFullDayMinutes.trim() !== "")
      rules.minimumFullDayMinutes = Number(minimumFullDayMinutes);
    if (overtimeThresholdMinutes.trim() !== "")
      rules.overtimeThresholdMinutes = Number(overtimeThresholdMinutes);
    if (geofenceRadiusMeters.trim() !== "")
      rules.geofenceRadiusMeters = Number(geofenceRadiusMeters);
    if (maxAcceptableAccuracyMeters.trim() !== "")
      rules.maxAcceptableAccuracyMeters = Number(maxAcceptableAccuracyMeters);
    if (allowRemote !== "inherit")
      rules.allowRemoteAttendance = allowRemote === "true";
    if (permittedMethods.length > 0)
      rules.permittedAttendanceMethods = permittedMethods;
    return rules;
  }

  // Compute plain-language before -> after diff when editing an existing published rule
  const pendingDiff = basePolicy
    ? (() => {
        const nextRules = buildDraftRulesObject();
        const prior = basePolicy.rules;
        const keys = Array.from(
          new Set([...Object.keys(prior), ...Object.keys(nextRules)]),
        );
        return keys.map((key) => {
          const before = prior[key];
          const after =
            nextRules[key] !== undefined
              ? nextRules[key]
              : resetUnspecified
                ? undefined
                : prior[key];
          return {
            key,
            before,
            after,
            changed: JSON.stringify(before) !== JSON.stringify(after),
          };
        });
      })()
    : [];

  async function handleSaveDraft(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/policies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          domain: "ATTENDANCE",
          scopeType,
          scopeId: scopeType === "ORGANIZATION" ? null : scopeId || null,
          basePolicyId:
            basePolicy && !resetUnspecified ? basePolicy.id : null,
          name: name.trim(),
          effectiveFrom,
          effectiveTo: effectiveTo || null,
          rules: buildDraftRulesObject(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(
          body.error?.message ??
            "Could not save draft. Check the start date and values, then try again.",
        );
        return;
      }
      setShowEditor(false);
      setBasePolicy(null);
      setMessage(
        "Draft saved. Review it in the list below and click Publish when you're ready.",
      );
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
        body: JSON.stringify({
          supersedePrior,
          resetUnspecifiedFields: resetUnspecified,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not publish this rule.");
        return;
      }
      setMessage("Rule published and active for its effective dates.");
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
        setError(
          body.error?.message ?? "Could not check rules for that selection.",
        );
        return;
      }
      setPreviewResult(body);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">
            Attendance rules
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Set late allowance, lunch breaks, and clock-in options. Changing one
            setting keeps all your other rules intact.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/help#getting-started"
            className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            How to use
          </a>
          {canWrite && (
            <button
              type="button"
              onClick={() =>
                activeOrgDefault
                  ? loadPolicyIntoEditor(activeOrgDefault)
                  : startNewRule()
              }
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              {activeOrgDefault ? "Edit rules" : "Create rule"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-text)]"
        >
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg border border-emerald-200 bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-text)]">
          {message}
        </div>
      )}

      {/* Plain-language summary of active business rules */}
      {activeOrgDefault && (
        <section className="rounded-xl border border-[var(--border)] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Current business default ({activeOrgDefault.name}, v
              {activeOrgDefault.version})
            </h2>
            <span className="text-xs text-slate-500">
              Active since {activeOrgDefault.effectiveFrom}
            </span>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Late allowance</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {formatRuleValue(
                  "gracePeriodMinutes",
                  activeOrgDefault.rules.gracePeriodMinutes,
                )}{" "}
                min
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Lunch / break rule</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {formatRuleValue(
                  "breakHandlingMode",
                  activeOrgDefault.rules.breakHandlingMode,
                )}
                {activeOrgDefault.rules.fixedBreakMinutes !== undefined
                  ? ` (${activeOrgDefault.rules.fixedBreakMinutes} min)`
                  : ""}
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Clock-in methods</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {formatRuleValue(
                  "permittedAttendanceMethods",
                  activeOrgDefault.rules.permittedAttendanceMethods,
                )}
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Remote check-in</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {formatRuleValue(
                  "allowRemoteAttendance",
                  activeOrgDefault.rules.allowRemoteAttendance,
                )}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* Editor form (loads ALL current values when editing a published rule!) */}
      {canWrite && showEditor && (
        <form
          onSubmit={(e) => void handleSaveDraft(e)}
          className="space-y-4 rounded-xl border border-[#C7D2FE] bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {basePolicy
                  ? `Update "${basePolicy.name}"`
                  : "Create draft rule"}
              </h2>
              {basePolicy && (
                <p className="text-xs text-slate-600">
                  Loaded all current values from v{basePolicy.version}. Any
                  setting you don&apos;t change is kept automatically.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowEditor(false);
                setBasePolicy(null);
              }}
              className="text-xs font-medium text-slate-600 underline"
            >
              Cancel
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="pol-name"
                className="block text-xs font-medium text-slate-700"
              >
                Rule name
              </label>
              <input
                id="pol-name"
                required
                aria-label="Policy name"
                placeholder="e.g. Updated Late Allowance"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="pol-scope"
                className="block text-xs font-medium text-slate-700"
              >
                Applies to
              </label>
              <select
                id="pol-scope"
                aria-label="Policy scope"
                value={scopeType}
                disabled={Boolean(basePolicy)}
                onChange={(e) => {
                  setScopeType(e.target.value);
                  setScopeId("");
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50"
              >
                <option value="ORGANIZATION">Whole business (default)</option>
                <option value="WORKPLACE">One location</option>
                <option value="DEPARTMENT">One team / department</option>
                <option value="EMPLOYEE">One person</option>
              </select>
            </div>

            {scopeType === "WORKPLACE" && (
              <div>
                <label
                  htmlFor="pol-wp"
                  className="block text-xs font-medium text-slate-700"
                >
                  Location
                </label>
                <select
                  id="pol-wp"
                  required
                  aria-label="Target workplace"
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Choose a location...</option>
                  {workplaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {scopeType === "DEPARTMENT" && (
              <div>
                <label
                  htmlFor="pol-dept"
                  className="block text-xs font-medium text-slate-700"
                >
                  Team / Department
                </label>
                <select
                  id="pol-dept"
                  required
                  aria-label="Target department"
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Choose a team...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {scopeType === "EMPLOYEE" && (
              <div>
                <label
                  htmlFor="pol-emp"
                  className="block text-xs font-medium text-slate-700"
                >
                  Person
                </label>
                <select
                  id="pol-emp"
                  required
                  aria-label="Target employee"
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Choose a person...</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="pol-from"
                className="block text-xs font-medium text-slate-700"
              >
                Takes effect on
              </label>
              <input
                id="pol-from"
                type="date"
                required
                aria-label="Effective from"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="pol-grace"
                className="block text-xs font-medium text-slate-700"
              >
                Late arrival allowance (minutes)
              </label>
              <input
                id="pol-grace"
                type="number"
                min={0}
                max={180}
                aria-label="Grace period minutes"
                value={gracePeriodMinutes}
                onChange={(e) => setGracePeriodMinutes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="pol-break-mode"
                className="block text-xs font-medium text-slate-700"
              >
                Lunch / break rule
              </label>
              <select
                id="pol-break-mode"
                aria-label="Break handling mode"
                value={breakHandlingMode}
                onChange={(e) => setBreakHandlingMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Keep current / inherit</option>
                <option value="FIXED_DEDUCTION">Fixed lunch deduction</option>
                <option value="ACTUAL_PUNCHES">Actual break punches</option>
                <option value="GREATER_OF_FIXED_OR_ACTUAL">
                  Whichever is longer
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="pol-break-min"
                className="block text-xs font-medium text-slate-700"
              >
                Fixed lunch break (minutes)
              </label>
              <input
                id="pol-break-min"
                type="number"
                min={0}
                max={240}
                aria-label="Fixed break minutes"
                value={fixedBreakMinutes}
                onChange={(e) => setFixedBreakMinutes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">
              How can staff clock in?
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(["GEOFENCE", "KIOSK", "REMOTE", "FIELD_VISIT"] as const).map(
                (m) => (
                  <label
                    key={m}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
                  >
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
                    {METHOD_LABELS[m]}
                  </label>
                ),
              )}
            </div>
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">
              Advanced settings (end date, radius, early leave, overtime, GPS
              limit)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="date"
                aria-label="Effective to"
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min={10}
                max={5000}
                aria-label="Geofence radius override"
                placeholder="Check-in radius (m)"
                value={geofenceRadiusMeters}
                onChange={(e) => setGeofenceRadiusMeters(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                max={180}
                aria-label="Early grace minutes"
                placeholder="Early leave allowance (min)"
                value={earlyGraceMinutes}
                onChange={(e) => setEarlyGraceMinutes(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min={60}
                max={960}
                aria-label="Full-day target minutes"
                placeholder="Full-day target (min)"
                value={minimumFullDayMinutes}
                onChange={(e) => setMinimumFullDayMinutes(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min={60}
                max={960}
                aria-label="Overtime threshold minutes"
                placeholder="Overtime starts after (min)"
                value={overtimeThresholdMinutes}
                onChange={(e) => setOvertimeThresholdMinutes(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min={5}
                max={500}
                aria-label="Max GPS accuracy meters"
                placeholder="Max GPS uncertainty (m)"
                value={maxAcceptableAccuracyMeters}
                onChange={(e) => setMaxAcceptableAccuracyMeters(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                aria-label="Remote attendance rule"
                value={allowRemote}
                onChange={(e) =>
                  setAllowRemote(e.target.value as "inherit" | "true" | "false")
                }
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="inherit">Remote (keep current)</option>
                <option value="true">Allow remote check-in</option>
                <option value="false">Disallow remote check-in</option>
              </select>
              {basePolicy && (
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={resetUnspecified}
                    onChange={(e) => setResetUnspecified(e.target.checked)}
                  />
                  Reset blank fields to defaults
                </label>
              )}
            </div>
          </details>

          {/* Before-publishing diff preview */}
          {basePolicy && pendingDiff.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 text-xs">
              <p className="font-semibold text-slate-900">
                What changes when you publish this draft
              </p>
              <p className="mt-0.5 text-slate-600">
                Takes effect on <strong>{effectiveFrom}</strong>. Previous rule
                stays in place through{" "}
                <strong>{dayBefore(effectiveFrom) || "—"}</strong>.
              </p>
              <ul className="mt-2 space-y-1">
                {pendingDiff.map((item) => (
                  <li
                    key={item.key}
                    className={
                      item.changed
                        ? "font-medium text-slate-900"
                        : "text-slate-500"
                    }
                  >
                    {FIELD_LABELS[item.key] ?? item.key}:{" "}
                    {formatRuleValue(item.key, item.before)} →{" "}
                    <strong>{formatRuleValue(item.key, item.after)}</strong>
                    {!item.changed ? " (preserved)" : " (changed)"}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowEditor(false);
                setBasePolicy(null);
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              Save draft
            </button>
          </div>
        </form>
      )}

      {/* Live rule check */}
      <section className="space-y-4 rounded-xl border border-[var(--border)] bg-white p-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Check which rules apply
          </h2>
          <p className="text-xs text-slate-500">
            Pick a date and person to see the exact rules in effect and where
            each setting comes from.
          </p>
        </div>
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
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Person
            </label>
            <select
              aria-label="Preview employee"
              value={previewEmpId}
              onChange={(e) => setPreviewEmpId(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Whole business default</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Location (optional)
            </label>
            <select
              aria-label="Preview workplace"
              value={previewWpId}
              onChange={(e) => setPreviewWpId(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Use their home location</option>
              {workplaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Check rules
          </button>
        </form>

        {previewResult && (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Setting</th>
                  <th className="px-3 py-2">Value on {previewResult.date}</th>
                  <th className="px-3 py-2">Comes from</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Object.entries(previewResult.resolved).map(([key, val]) => {
                  const src = previewResult.sources[key];
                  return (
                    <tr key={key}>
                      <td className="px-3 py-2 font-medium text-slate-800">
                        {FIELD_LABELS[key] ?? key}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {formatRuleValue(key, val)}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {src
                          ? `${SCOPE_LABELS[src.scopeType] ?? src.scopeType} — ${src.policyName}${src.version ? ` (v${src.version})` : ""}`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Rule versions & history */}
      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Saved &amp; past rules
          </h2>
          {canWrite && (
            <button
              type="button"
              onClick={startNewRule}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              + Add location / team / person override
            </button>
          )}
        </div>

        {canPublish && (
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={supersedePrior}
              onChange={(e) => setSupersedePrior(e.target.checked)}
            />
            Replace earlier ongoing rule from the new start date (keeps earlier
            dates unchanged and preserves unspecified fields)
          </label>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Rule</th>
                <th className="px-3 py-2">Applies to</th>
                <th className="px-3 py-2">Dates</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {policies.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-3 py-6 text-center text-slate-500"
                  >
                    No custom rules yet — platform defaults apply.
                  </td>
                </tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-slate-900">
                        {p.name}
                      </span>{" "}
                      <span className="font-mono text-slate-500">
                        v{p.version}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {SCOPE_LABELS[p.scopeType] ?? p.scopeType}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600">
                      {p.effectiveFrom} → {p.effectiveTo ?? "ongoing"}
                    </td>
                    <td className="px-3 py-2.5">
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
                    <td className="px-3 py-2.5 text-right space-x-3">
                      {p.status === "PUBLISHED" && canWrite && (
                        <button
                          type="button"
                          onClick={() => loadPolicyIntoEditor(p)}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Edit rule
                        </button>
                      )}
                      {p.status === "DRAFT" && canPublish && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePublish(p.id)}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Publish
                        </button>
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
