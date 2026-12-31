"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface WorkplaceRow {
  id: string;
  code: string;
  name: string;
  type: string;
  timezone: string;
  geofenceRadiusMeters: number;
  latitude: number | null;
  longitude: number | null;
  allowRemoteAttendance: boolean;
  permittedAttendanceMethods: string[];
  isActive: boolean;
}

interface AlternateRow {
  id: string;
  employee: { id: string; employeeCode: string; fullName: string };
  workplace: { id: string; code: string; name: string; type: string };
  effectiveFrom: string | null;
  effectiveTo: string | null;
  reason: string | null;
}

const METHOD_LABELS: Record<string, string> = {
  GEOFENCE: "Phone location (GPS)",
  KIOSK: "Counter tablet (Kiosk)",
  REMOTE: "Remote / work from home",
  FIELD_VISIT: "Customer site visit",
};

const TYPE_LABELS: Record<string, string> = {
  OFFICE: "Office",
  RETAIL_BRANCH: "Retail branch",
  WAREHOUSE: "Warehouse",
  FIELD_TERRITORY: "Field sales area",
  CUSTOMER_SITE: "Customer site",
};

const ALL_METHODS = ["GEOFENCE", "KIOSK", "REMOTE", "FIELD_VISIT"] as const;

function makeCodeFromName(name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 12);
  return cleaned.length >= 2 ? cleaned : "SITE-1";
}

export function WorkplacesClient({
  workplaces,
  alternates,
  employees,
  canEdit,
  canManageAlternates,
  capabilities,
}: {
  workplaces: WorkplaceRow[];
  alternates: AlternateRow[];
  employees: Array<{ id: string; employeeCode: string; fullName: string }>;
  canEdit: boolean;
  canManageAlternates: boolean;
  capabilities: Record<string, boolean>;
}) {
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(workplaces.length === 0);
  const [code, setCode] = useState("");
  const [codeEdited, setCodeEdited] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState("OFFICE");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [radius, setRadius] = useState("50");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [allowRemote, setAllowRemote] = useState(false);
  const [methods, setMethods] = useState<string[]>(["GEOFENCE"]);

  // Edit existing location state
  const [editingWp, setEditingWp] = useState<WorkplaceRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editTimezone, setEditTimezone] = useState("Asia/Kolkata");
  const [editRadius, setEditRadius] = useState("50");
  const [editLat, setEditLat] = useState("");
  const [editLng, setEditLng] = useState("");
  const [editRemote, setEditRemote] = useState(false);
  const [editMethods, setEditMethods] = useState<string[]>(["GEOFENCE"]);

  // Authorized extra work locations
  const [altEmpId, setAltEmpId] = useState(employees[0]?.id ?? "");
  const [altWpId, setAltWpId] = useState(workplaces[0]?.id ?? "");
  const [altReason, setAltReason] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggleMethod(method: string) {
    setMethods((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method],
    );
  }

  function startEditWorkplace(wp: WorkplaceRow) {
    setEditingWp(wp);
    setEditName(wp.name);
    setEditTimezone(wp.timezone);
    setEditRadius(String(wp.geofenceRadiusMeters));
    setEditLat(wp.latitude !== null ? String(wp.latitude) : "");
    setEditLng(wp.longitude !== null ? String(wp.longitude) : "");
    setEditRemote(wp.allowRemoteAttendance);
    setEditMethods([...wp.permittedAttendanceMethods]);
    setError(null);
    setMessage(null);
  }

  function toggleEditMethod(method: string) {
    setEditMethods((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method],
    );
  }

  async function handleCreateWorkplace(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    const hasLat = lat.trim() !== "";
    const hasLng = lng.trim() !== "";
    if (hasLat !== hasLng) {
      setError(
        "Enter both latitude and longitude under Advanced settings, or leave both blank for now.",
      );
      setBusy(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/workplaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: (code || makeCodeFromName(name)).trim().toUpperCase(),
          name: name.trim(),
          type,
          timezone: timezone.trim(),
          geofenceRadiusMeters: Number(radius),
          latitude: hasLat ? Number(lat) : null,
          longitude: hasLng ? Number(lng) : null,
          allowRemoteAttendance: allowRemote,
          permittedAttendanceMethods: methods,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(
          body.error?.message ??
            "Could not save this location. Check the radius (10–5000 m) and try again.",
        );
        return;
      }
      setCode("");
      setCodeEdited(false);
      setName("");
      setLat("");
      setLng("");
      setShowAdd(false);
      setMessage("Location added.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingWp) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const hasLat = editLat.trim() !== "";
    const hasLng = editLng.trim() !== "";
    if (hasLat !== hasLng) {
      setError(
        "Enter both latitude and longitude under Advanced settings, or clear both.",
      );
      setBusy(false);
      return;
    }

    try {
      const res = await fetch(`/api/v1/workplaces/${editingWp.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          timezone: editTimezone.trim(),
          geofenceRadiusMeters: Number(editRadius),
          latitude: hasLat ? Number(editLat) : null,
          longitude: hasLng ? Number(editLng) : null,
          allowRemoteAttendance: editRemote,
          permittedAttendanceMethods: editMethods,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not update this location.");
        return;
      }
      setMessage(`Saved changes to ${editName.trim()}.`);
      setEditingWp(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignAlternate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/workplaces/alternates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId: altEmpId,
          workplaceId: altWpId,
          reason: altReason.trim() || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Could not save this extra location.");
        return;
      }
      setAltReason("");
      setMessage("Extra work location approved.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveAlternate(id: string) {
    setBusy(true);
    setError(null);
    try {
      await fetch(`/api/v1/workplaces/alternates/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">
            Locations &amp; work sites
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Add the offices, stores, or sites where your team works and choose
            how they are allowed to check in.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/help#getting-started"
            className="inline-flex min-h-[38px] items-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] sm:hidden"
          >
            How to use
          </a>
          {canEdit && workplaces.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowAdd((v) => !v);
                setEditingWp(null);
              }}
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              {showAdd ? "Close form" : "+ Add location"}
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

      {canEdit && showAdd && (
        <form
          onSubmit={(e) => void handleCreateWorkplace(e)}
          className="space-y-4 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Add a location
            </h2>
            <p className="text-xs text-slate-500">
              Start with a name and check-in area. You can add exact map
              coordinates later under Advanced settings.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="site-name"
                className="block text-sm font-medium text-slate-800"
              >
                Location name
              </label>
              <input
                id="site-name"
                required
                placeholder="e.g. Main Street Store"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!codeEdited) setCode(makeCodeFromName(e.target.value));
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="site-type"
                className="block text-sm font-medium text-slate-800"
              >
                Type of location
              </label>
              <select
                id="site-type"
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="OFFICE">Office</option>
                <option value="RETAIL_BRANCH">Retail branch</option>
                <option value="WAREHOUSE">Warehouse</option>
                <option value="FIELD_TERRITORY">
                  Field sales area
                  {!capabilities.field_sales ? " (turn on in Settings first)" : ""}
                </option>
                <option value="CUSTOMER_SITE">
                  Customer site
                  {!capabilities.field_sales ? " (turn on in Settings first)" : ""}
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="site-radius"
                className="block text-sm font-medium text-slate-800"
              >
                Check-in area radius (meters)
              </label>
              <input
                id="site-radius"
                type="number"
                min={10}
                max={5000}
                required
                value={radius}
                onChange={(e) => setRadius(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-slate-500">
                50 m works well for most offices and shops.
              </p>
            </div>

            <div className="flex items-center pt-5">
              <label className="flex items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={allowRemote}
                  onChange={(e) => setAllowRemote(e.target.checked)}
                />
                Allow staff to check in remotely (work from home)
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-800">
              How can staff check in here?
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {ALL_METHODS.map((m) => (
                <label
                  key={m}
                  className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={methods.includes(m)}
                    onChange={() => toggleMethod(m)}
                  />
                  <span>{METHOD_LABELS[m]}</span>
                </label>
              ))}
            </div>
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">
              Advanced settings (short code, time zone, map coordinates)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="site-code"
                  className="block text-xs font-medium text-slate-700"
                >
                  Location code
                </label>
                <input
                  id="site-code"
                  placeholder="MAIN-ST"
                  value={code}
                  onChange={(e) => {
                    setCodeEdited(true);
                    setCode(e.target.value);
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="site-tz"
                  className="block text-xs font-medium text-slate-700"
                >
                  Time zone
                </label>
                <input
                  id="site-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="site-lat"
                  className="block text-xs font-medium text-slate-700"
                >
                  Latitude (optional)
                </label>
                <input
                  id="site-lat"
                  type="number"
                  step="any"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  placeholder="12.9716"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="site-lng"
                  className="block text-xs font-medium text-slate-700"
                >
                  Longitude (optional)
                </label>
                <input
                  id="site-lng"
                  type="number"
                  step="any"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  placeholder="77.5946"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
            </div>
          </details>

          <div className="flex justify-end gap-2">
            {workplaces.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={busy || methods.length === 0}
              className="rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {busy ? "Saving..." : "Save location"}
            </button>
          </div>
        </form>
      )}

      {workplaces.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No locations added yet
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Add your first office, store, or site above so you can assign staff
            and set check-in rules.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-xl border border-[var(--border)] bg-white md:block">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-medium uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Check-in area</th>
                  <th className="px-4 py-3">Check-in methods</th>
                  <th className="px-4 py-3">Remote</th>
                  {canEdit && <th className="px-4 py-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workplaces.map((wp) => (
                  <tr key={wp.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{wp.name}</div>
                      <div className="font-mono text-xs text-slate-500">
                        {wp.code} · {wp.timezone}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {TYPE_LABELS[wp.type] ?? wp.type}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-900">
                      {wp.geofenceRadiusMeters} m
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {wp.permittedAttendanceMethods
                        .map((m) => METHOD_LABELS[m] ?? m)
                        .join(", ")}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {wp.allowRemoteAttendance ? "Allowed" : "No"}
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => startEditWorkplace(wp)}
                          className="text-xs font-medium text-[var(--accent)] hover:underline"
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone-friendly cards */}
          <div className="space-y-3 md:hidden">
            {workplaces.map((wp) => (
              <article
                key={wp.id}
                className="rounded-xl border border-[var(--border)] bg-white p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {wp.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {TYPE_LABELS[wp.type] ?? wp.type} · {wp.geofenceRadiusMeters} m
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => startEditWorkplace(wp)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-[var(--accent)]"
                    >
                      Edit
                    </button>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {wp.permittedAttendanceMethods
                    .map((m) => METHOD_LABELS[m] ?? m)
                    .join(" · ")}
                </p>
              </article>
            ))}
          </div>
        </>
      )}

      {editingWp && canEdit && (
        <form
          onSubmit={(e) => void handleSaveEdit(e)}
          className="space-y-4 rounded-xl border border-[#C7D2FE] bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Edit {editingWp.name}
            </h2>
            <button
              type="button"
              onClick={() => setEditingWp(null)}
              className="text-xs font-medium text-slate-600 underline"
            >
              Cancel
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="edit-site-name"
                className="block text-xs font-medium text-slate-700"
              >
                Location name
              </label>
              <input
                id="edit-site-name"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="edit-site-radius"
                className="block text-xs font-medium text-slate-700"
              >
                Check-in area radius (meters)
              </label>
              <input
                id="edit-site-radius"
                type="number"
                min={10}
                max={5000}
                required
                value={editRadius}
                onChange={(e) => setEditRadius(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={editRemote}
                  onChange={(e) => setEditRemote(e.target.checked)}
                />
                Allow remote check-in
              </label>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {ALL_METHODS.map((m) => (
              <label
                key={m}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
              >
                <input
                  type="checkbox"
                  checked={editMethods.includes(m)}
                  onChange={() => toggleEditMethod(m)}
                />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">
              Advanced settings (time zone, map coordinates)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <input
                required
                aria-label="Edit timezone"
                value={editTimezone}
                onChange={(e) => setEditTimezone(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                step="any"
                aria-label="Edit latitude"
                placeholder="Latitude"
                value={editLat}
                onChange={(e) => setEditLat(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                step="any"
                aria-label="Edit longitude"
                placeholder="Longitude"
                value={editLng}
                onChange={(e) => setEditLng(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>
          </details>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingWp(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || editMethods.length === 0}
              className="rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              Save changes
            </button>
          </div>
        </form>
      )}

      {workplaces.length > 1 && employees.length > 0 && (
        <section className="keka-card p-5 space-y-4">
          <div className="border-b border-[var(--border)] pb-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Extra approved locations
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Let someone check in at a second branch in addition to their home
              location.
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
            {canManageAlternates && (
              <form
                onSubmit={(e) => void handleAssignAlternate(e)}
                className="lg:col-span-5 grid gap-3 sm:grid-cols-2"
              >
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Team member
                  </label>
                  <select
                    aria-label="Employee"
                    value={altEmpId}
                    onChange={(e) => setAltEmpId(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                  >
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Extra location
                  </label>
                  <select
                    aria-label="Alternate workplace"
                    value={altWpId}
                    onChange={(e) => setAltWpId(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2 text-sm"
                  >
                    {workplaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    Reason (optional)
                  </label>
                  <input
                    aria-label="Reason"
                    placeholder="e.g. Cross-branch cover shifts"
                    value={altReason}
                    onChange={(e) => setAltReason(e.target.value)}
                    className="mt-1 w-full rounded-[8px] border border-[var(--border-strong)] px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-[38px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                  >
                    Approve extra location
                  </button>
                </div>
              </form>
            )}

            <div className="lg:col-span-7">
              {alternates.length === 0 ? (
                <div className="rounded-[9px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                  No extra locations approved yet.
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border)] rounded-[9px] border border-[var(--border)] text-xs">
                  {alternates.map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                    >
                      <span>
                        <strong className="text-[var(--text-primary)]">
                          {a.employee.fullName}
                        </strong>{" "}
                        can also check in at{" "}
                        <strong className="text-[var(--accent)]">
                          {a.workplace.name}
                        </strong>
                        {a.reason ? ` (${a.reason})` : ""}
                      </span>
                      {canManageAlternates && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveAlternate(a.id)}
                          className="font-semibold text-[var(--err-text)] hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
