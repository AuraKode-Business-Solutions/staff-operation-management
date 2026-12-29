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

const ALL_METHODS = ["GEOFENCE", "KIOSK", "REMOTE", "FIELD_VISIT"] as const;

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
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState("OFFICE");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [radius, setRadius] = useState("50");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [allowRemote, setAllowRemote] = useState(false);
  const [methods, setMethods] = useState<string[]>(["GEOFENCE"]);

  const [altEmpId, setAltEmpId] = useState(employees[0]?.id ?? "");
  const [altWpId, setAltWpId] = useState(workplaces[0]?.id ?? "");
  const [altReason, setAltReason] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Inline edit state for existing workplaces
  const [editingWp, setEditingWp] = useState<WorkplaceRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editTimezone, setEditTimezone] = useState("Asia/Kolkata");
  const [editRadius, setEditRadius] = useState("50");
  const [editLat, setEditLat] = useState("");
  const [editLng, setEditLng] = useState("");
  const [editRemote, setEditRemote] = useState(false);
  const [editMethods, setEditMethods] = useState<string[]>(["GEOFENCE"]);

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

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingWp) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/workplaces/${editingWp.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          timezone: editTimezone.trim(),
          geofenceRadiusMeters: Number(editRadius),
          latitude: editLat.trim() ? Number(editLat) : null,
          longitude: editLng.trim() ? Number(editLng) : null,
          allowRemoteAttendance: editRemote,
          permittedAttendanceMethods: editMethods,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to update workplace.");
        return;
      }
      setMessage(`Updated ${editName.trim()}.`);
      setEditingWp(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function toggleMethod(method: string) {
    setMethods((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method],
    );
  }

  async function handleCreateWorkplace(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/workplaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          name: name.trim(),
          type,
          timezone: timezone.trim(),
          geofenceRadiusMeters: Number(radius),
          latitude: lat.trim() ? Number(lat) : null,
          longitude: lng.trim() ? Number(lng) : null,
          allowRemoteAttendance: allowRemote,
          permittedAttendanceMethods: methods,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? "Failed to create workplace.");
        return;
      }
      setCode("");
      setName("");
      setLat("");
      setLng("");
      setMessage("Workplace created.");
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
        setError(body.error?.message ?? "Failed to assign alternate site.");
        return;
      }
      setAltReason("");
      setMessage("Alternate work location assigned.");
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
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Workplaces &amp; Sites
        </h1>
        <p className="text-sm text-slate-600">
          Configure coordinates, timezones, geofence radii (50 m default),
          remote permissions, attendance methods, and authorized alternate sites.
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

      {canEdit && (
        <form
          onSubmit={(e) => void handleCreateWorkplace(e)}
          className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Add workplace or site
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              required
              aria-label="Site code"
              placeholder="Code (e.g. HQ-01)"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm"
            />
            <input
              required
              aria-label="Site name"
              placeholder="Site name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Site type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="OFFICE">Office</option>
              <option value="RETAIL_BRANCH">Retail Branch</option>
              <option value="WAREHOUSE">Warehouse</option>
              <option value="FIELD_TERRITORY">
                Field Territory{!capabilities.field_sales ? " (field_sales disabled)" : ""}
              </option>
              <option value="CUSTOMER_SITE">
                Customer Site{!capabilities.field_sales ? " (field_sales disabled)" : ""}
              </option>
            </select>

            <input
              required
              aria-label="Timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              min={10}
              max={5000}
              required
              aria-label="Geofence radius meters"
              value={radius}
              onChange={(e) => setRadius(e.target.value)}
              placeholder="Radius (m)"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={allowRemote}
                onChange={(e) => setAllowRemote(e.target.checked)}
              />
              Allow remote attendance
            </label>

            <input
              type="number"
              step="any"
              aria-label="Latitude"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              placeholder="Latitude (optional)"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              step="any"
              aria-label="Longitude"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              placeholder="Longitude (optional)"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <span className="font-medium">Permitted methods:</span>
            {ALL_METHODS.map((m) => (
              <label key={m} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={methods.includes(m)}
                  onChange={() => toggleMethod(m)}
                />
                {m}
              </label>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || methods.length === 0}
              className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              Add workplace
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Site</th>
              <th className="px-4 py-3">Type / TZ</th>
              <th className="px-4 py-3">Coordinates</th>
              <th className="px-4 py-3">Geofence</th>
              <th className="px-4 py-3">Methods</th>
              <th className="px-4 py-3">Remote</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {workplaces.map((wp) => (
              <tr key={wp.id}>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{wp.name}</div>
                  <div className="font-mono text-slate-500">{wp.code}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">
                  <div>{wp.type}</div>
                  <div className="font-mono">{wp.timezone}</div>
                </td>
                <td className="px-4 py-3 font-mono text-slate-600">
                  {wp.latitude !== null && wp.longitude !== null
                    ? `${wp.latitude}, ${wp.longitude}`
                    : "Not set"}
                </td>
                <td className="px-4 py-3">
                  <span className="font-mono text-slate-900">
                    {wp.geofenceRadiusMeters} m
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => startEditWorkplace(wp)}
                      className="ml-2 text-[var(--accent)] underline"
                    >
                      Edit
                    </button>
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-slate-700">
                  {wp.permittedAttendanceMethods.join(", ")}
                </td>
                <td className="px-4 py-3">
                  {wp.allowRemoteAttendance ? "Allowed" : "No"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editingWp && canEdit && (
        <form
          onSubmit={(e) => void handleSaveEdit(e)}
          className="rounded-lg border border-teal-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Edit workplace: {editingWp.name} ({editingWp.code})
            </h2>
            <button
              type="button"
              onClick={() => setEditingWp(null)}
              className="text-xs text-slate-600 underline"
            >
              Cancel edit
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              required
              aria-label="Edit site name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              required
              aria-label="Edit timezone"
              value={editTimezone}
              onChange={(e) => setEditTimezone(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              min={10}
              max={5000}
              required
              aria-label="Edit geofence radius meters"
              value={editRadius}
              onChange={(e) => setEditRadius(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              step="any"
              aria-label="Edit latitude"
              placeholder="Latitude"
              value={editLat}
              onChange={(e) => setEditLat(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              type="number"
              step="any"
              aria-label="Edit longitude"
              placeholder="Longitude"
              value={editLng}
              onChange={(e) => setEditLng(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={editRemote}
                onChange={(e) => setEditRemote(e.target.checked)}
              />
              Allow remote attendance
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <span className="font-medium">Permitted methods:</span>
            {ALL_METHODS.map((m) => (
              <label key={m} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editMethods.includes(m)}
                  onChange={() => toggleEditMethod(m)}
                />
                {m}
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingWp(null)}
              className="rounded-md border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || editMethods.length === 0}
              className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              Save changes
            </button>
          </div>
        </form>
      )}

      <section className="rounded-lg border border-[var(--border)] bg-white p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">
          Authorized Alternate Work Locations
        </h2>
        {canManageAlternates && employees.length > 0 && workplaces.length > 0 && (
          <form
            onSubmit={(e) => void handleAssignAlternate(e)}
            className="grid gap-3 sm:grid-cols-4"
          >
            <select
              aria-label="Employee"
              value={altEmpId}
              onChange={(e) => setAltEmpId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} ({emp.employeeCode})
                </option>
              ))}
            </select>
            <select
              aria-label="Alternate workplace"
              value={altWpId}
              onChange={(e) => setAltWpId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {workplaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
            <input
              aria-label="Reason"
              placeholder="Reason (optional)"
              value={altReason}
              onChange={(e) => setAltReason(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Authorize site
            </button>
          </form>
        )}

        <ul className="divide-y divide-slate-100 text-xs">
          {alternates.length === 0 ? (
            <li className="py-3 text-slate-500">
              No alternate work locations authorized.
            </li>
          ) : (
            alternates.map((a) => (
              <li
                key={a.id}
                className="flex items-center justify-between py-2.5"
              >
                <span>
                  <strong className="text-slate-900">
                    {a.employee.fullName}
                  </strong>{" "}
                  → {a.workplace.name} ({a.workplace.code})
                  {a.reason ? ` — ${a.reason}` : ""}
                </span>
                {canManageAlternates && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveAlternate(a.id)}
                    className="text-red-700 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </li>
            ))
          )}
        </ul>
      </section>
    </div>
  );
}
