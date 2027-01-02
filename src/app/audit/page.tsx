import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { StatusTag } from "@/components/editorial-ui";
import { listAuditEventsForActor } from "@/modules/audit/service";
import { hasPermission } from "@/modules/auth/permissions";
import { getSessionContext } from "@/server/auth-context";
import { getPrisma } from "@/server/db";
import { getEnabledCapabilityKeys } from "@/server/shell-capabilities";

export const dynamic = "force-dynamic";

function formatActionLabel(action: string): string {
  return action
    .replaceAll(".", " · ")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function actionTone(action: string): "ok" | "warn" | "err" | "info" | "neutral" {
  if (action.includes("approved") || action.includes("created") || action.includes("published")) {
    return "ok";
  }
  if (action.includes("rejected") || action.includes("revoked") || action.includes("deactivated")) {
    return "err";
  }
  if (action.includes("cancelled") || action.includes("cancel") || action.includes("withdrawn")) {
    return "warn";
  }
  return "info";
}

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
      <div className="w-full space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] pb-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] lg:text-[26px]">
              Audit Log
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Tamper-evident record of recent organization, staff, scheduling,
              attendance, and leave actions.
            </p>
          </div>
          <span className="rounded-[8px] border border-[var(--color-brand-indigo-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] tnum">
            {events.length} recent event{events.length === 1 ? "" : "s"}
          </span>
        </header>

        <div className="keka-card overflow-x-auto">
          <table className="min-w-full divide-y divide-[var(--border)] text-left text-[12.5px]">
            <thead className="bg-[var(--surface-subtle)] text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">When</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Record</th>
                <th className="px-5 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {events.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-10 text-center text-sm text-[var(--text-muted)]"
                  >
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                events.map((ev) => (
                  <tr
                    key={ev.id}
                    className="hover:bg-[var(--surface-subtle)] align-top"
                  >
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-[var(--text-secondary)] tnum">
                      {ev.createdAt.toLocaleString("en-IN", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusTag tone={actionTone(ev.action)} dot>
                        {formatActionLabel(ev.action)}
                      </StatusTag>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-primary)]">
                        {ev.entityType.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-[var(--accent)] hover:underline">
                          View details
                        </summary>
                        <pre className="mt-2 max-w-xl overflow-x-auto rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                          {JSON.stringify(ev.metadata, null, 2)}
                        </pre>
                      </details>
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
