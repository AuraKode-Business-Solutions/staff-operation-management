import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { listAuditEventsForActor } from "@/modules/audit/service";
import { hasPermission } from "@/modules/auth/permissions";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

export default async function AuditPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/audit");
  if (!ctx.activeMembership) redirect("/onboarding");
  if (!hasPermission(ctx.activeMembership.role, "audit:read")) {
    redirect("/employees");
  }

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const [events, enabledCapabilities] = await Promise.all([
    listAuditEventsForActor(getPrisma(), actor, { limit: 100 }),
    getEnabledCapabilityKeys(actor.organizationId),
  ]);

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
      enabledCapabilities={enabledCapabilities}
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Audit Log</h1>
          <p className="text-sm text-slate-600">
            Recent tenant-scoped organization, directory, invite, and capability
            events.
          </p>
        </div>

        <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp (UTC)</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600">
                      {ev.createdAt.toISOString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                      {ev.action}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {ev.entityType}
                    </td>
                    <td className="max-w-md truncate px-4 py-2.5 font-mono text-slate-600">
                      {JSON.stringify(ev.metadata)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
