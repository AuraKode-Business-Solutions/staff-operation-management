import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CsvImportClient } from "@/components/csv-import-client";
import { hasPermission } from "@/modules/auth/permissions";
import { getSessionContext } from "@/server/auth-context";

export const dynamic = "force-dynamic";

export default async function ImportEmployeesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/sign-in?next=/employees/import");
  if (!ctx.activeMembership) redirect("/onboarding");
  if (!hasPermission(ctx.activeMembership.role, "employee:import")) {
    redirect("/employees");
  }

  return (
    <AppShell
      user={{ displayName: ctx.displayName, email: ctx.email }}
      activeMembership={ctx.activeMembership}
      memberships={ctx.memberships}
    >
      <CsvImportClient />
    </AppShell>
  );
}
