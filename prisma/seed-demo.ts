/**
 * Repeatable local demo seed for Phase 5 (STRICTLY BLOCKED IN PRODUCTION).
 *
 * Usage:
 *   DATABASE_URL=postgresql://.../staff_ops_demo pnpm demo:seed
 *   DATABASE_URL=postgresql://.../staff_ops_demo pnpm demo:refresh
 *
 * Passwords are randomly generated per machine, stored ONLY in gitignored
 * `.demo-credentials.local.md`, and NEVER printed to stdout or committed.
 * Accounts are provisioned through Better Auth's supported `signUpEmail` API.
 */

import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createEmployee } from "../src/modules/directory/service";
import {
  createDepartment,
  updateOrganizationCapabilities,
} from "../src/modules/organizations/service";
import {
  createRoster,
  createShiftTemplate,
  publishRoster,
  upsertShiftAssignment,
} from "../src/modules/rosters/service";
import { addDaysIso, localDateTimeToUtc, utcToLocalIsoDate } from "../src/modules/rosters/time";
import {
  createConfiguredWorkplace,
  assignAlternateWorkplace,
} from "../src/modules/workplaces/service";
import { getAuth } from "../src/server/auth";
import { withTenantContext } from "../src/server/tenant";
import { STARTER_TEMPLATES } from "../src/modules/templates/catalog";
import type { ActorScope } from "../src/modules/auth/permissions";
import { seedPhase6DemoScenarios } from "./seed-demo-phase6";
import { seedPhase7DemoScenarios } from "./seed-demo-phase7";
import { seedPhase8DemoScenarios } from "./seed-demo-phase8";
import { seedPhase9DemoScenarios } from "./seed-demo-phase9";
import { seedPhase10DemoScenarios } from "./seed-demo-phase10";
import {
  appendOrReplaceFieldSection,
  seedPhase11DemoScenarios,
} from "./seed-demo-phase11";

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to run demo seed when NODE_ENV=production.");
}

const isRefreshDates = process.argv.includes("--refresh-dates");
const CREDS_PATH = path.join(process.cwd(), ".demo-credentials.local.md");

const EXPECTED_DEMO_DB = "staff_ops_demo";
const DEMO_ORG_1_ID = "d0000000-0000-4000-8000-000000000001";
const DEMO_ORG_1_SLUG = "brightleaf-bistro-demo";
const DEMO_ORG_2_ID = "d0000000-0000-4000-8000-000000000002";
const DEMO_ORG_2_SLUG = "brightleaf-retail-demo";
const TIMEZONE = "Asia/Kolkata";

// Bengaluru demo coordinates (use simulated browser GPS at these exact points!)
const ROASTERY_COORDS = { latitude: 12.9716, longitude: 77.5946, radius: 50 };
const AIRPORT_COORDS = { latitude: 13.1986, longitude: 77.7066, radius: 75 };
const INDIRANAGAR_COORDS = { latitude: 12.9784, longitude: 77.6408, radius: 50 };

interface DemoAccountSpec {
  key: string;
  email: string;
  displayName: string;
  roleLabel: string;
  branchLabel: string;
  purpose: string;
}

const ACCOUNT_SPECS: DemoAccountSpec[] = [
  {
    key: "owner",
    email: "owner@brightleaf.demo.local",
    displayName: "Asha Kulkarni (Owner)",
    roleLabel: "Owner (both businesses)",
    branchLabel: "All branches",
    purpose: "Manage both branches, review history, and switch between Brightleaf Coffee & Bistro and Brightleaf Retail Studio.",
  },
  {
    key: "admin",
    email: "admin@brightleaf.demo.local",
    displayName: "Rohan Deshmukh (Admin)",
    roleLabel: "Admin",
    branchLabel: "All branches (Bistro)",
    purpose: "Organization settings, attendance rules, rosters, and staff management across both Bistro branches.",
  },
  {
    key: "manager",
    email: "manager.roastery@brightleaf.demo.local",
    displayName: "Priya Menon (Branch Manager)",
    roleLabel: "Branch manager",
    branchLabel: "Central Roastery only",
    purpose: "Review pending punches and rosters for Central Roastery; blocked from Airport Kiosk records.",
  },
  {
    key: "employee_regular",
    email: "ananya@brightleaf.demo.local",
    displayName: "Ananya Nair",
    roleLabel: "Team member",
    branchLabel: "Central Roastery (+ Airport Kiosk alt)",
    purpose: "Regular morning shift today, ready for a fresh clock-in (try inside 50 m or at Airport Kiosk alternate site).",
  },
  {
    key: "employee_overnight",
    email: "vikram@brightleaf.demo.local",
    displayName: "Vikram Rao",
    roleLabel: "Team member (Overnight)",
    branchLabel: "Central Roastery",
    purpose: "Overnight shift (22:00–06:00) ending next day; try post-midnight clock-out attaching to the original session.",
  },
  {
    key: "employee_other_branch",
    email: "meera@brightleaf.demo.local",
    displayName: "Meera Iyer",
    roleLabel: "Team member (Other branch)",
    branchLabel: "Airport Kiosk",
    purpose: "Used to verify the Central Roastery manager cannot see or manage Airport Kiosk staff/punches.",
  },
  {
    key: "field_rep",
    email: "fieldrep@brightleaf.demo.local",
    displayName: "Devika Rao (Field Rep)",
    roleLabel: "Field rep",
    branchLabel: "Central Roastery / Bengaluru Central",
    purpose: "Open My Visits on a phone to check in/out by GPS or Site QR, test offline queueing, and verify out-of-scope visit denial.",
  },
];

function loadExistingPasswords(): Record<string, string> {
  if (!existsSync(CREDS_PATH)) return {};
  const text = readFileSync(CREDS_PATH, "utf8");
  const out: Record<string, string> = {};
  for (const spec of ACCOUNT_SPECS) {
    const escaped = spec.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\|\\s*\`${escaped}\`\\s*\\|\\s*\`([^\`]+)\``);
    const match = re.exec(text);
    if (match?.[1]) out[spec.email] = match[1];
  }
  return out;
}

function generateLocalPassword(): string {
  return `Demo-${randomBytes(9).toString("base64url")}9!`;
}

function writeCredentialsFile(passwords: Record<string, string>, dbName: string) {
  const rows = ACCOUNT_SPECS.map(
    (s) =>
      `| ${s.displayName} | ${s.roleLabel} | ${s.branchLabel} | \`${s.email}\` | \`${passwords[s.email]}\` | ${s.purpose} |`,
  ).join("\n");

  const content = `# Local Demo Credentials (UNTRACKED — DO NOT COMMIT)

- **Database:** \`${dbName}\`
- **App URL:** http://localhost:3000
- **Timezone:** \`${TIMEZONE}\`

| Name | Role | Branch | Email | Password | What to test |
| --- | --- | --- | --- | --- | --- |
${rows}

## Demo Coordinates for Simulated GPS Testing

| Branch | Latitude | Longitude | Radius |
| --- | --- | --- | --- |
| Central Roastery (Primary) | \`${ROASTERY_COORDS.latitude}\` | \`${ROASTERY_COORDS.longitude}\` | ${ROASTERY_COORDS.radius} m |
| Airport Kiosk (Alternate for Ananya) | \`${AIRPORT_COORDS.latitude}\` | \`${AIRPORT_COORDS.longitude}\` | ${AIRPORT_COORDS.radius} m |
| Indiranagar Shop (2nd org) | \`${INDIRANAGAR_COORDS.latitude}\` | \`${INDIRANAGAR_COORDS.longitude}\` | ${INDIRANAGAR_COORDS.radius} m |
`;
  writeFileSync(CREDS_PATH, content, { encoding: "utf8", mode: 0o600 });
}

async function ensureAuthUser(
  prisma: PrismaClient,
  spec: DemoAccountSpec,
  password: string,
): Promise<string> {
  const existing = await prisma.userAccount.findUnique({
    where: { email: spec.email },
    select: { id: true },
  });
  if (existing) return existing.id;

  const auth = getAuth();
  const res = await auth.api.signUpEmail({
    body: {
      name: spec.displayName,
      email: spec.email,
      password,
    },
  });

  // Mark synthetic clearly so demo accounts are distinguishable from real users.
  await prisma.userAccount.update({
    where: { id: res.user.id },
    data: { emailVerified: true, isSynthetic: true },
  });
  return res.user.id;
}

async function ensureOrganization(
  prisma: PrismaClient,
  params: {
    id: string;
    slug: string;
    name: string;
    industryTemplate: "HOSPITALITY" | "RETAIL";
    ownerUserId: string;
  },
) {
  const existing = await withTenantContext(prisma, params.id, (tx) =>
    tx.organization.findUnique({ where: { id: params.id } }),
  );
  if (existing) return existing;

  const orgId = params.id;
  const templateDef = STARTER_TEMPLATES[params.industryTemplate];
  const created = await withTenantContext(prisma, orgId, async (tx) => {
    const org = await tx.organization.create({
      data: {
        id: orgId,
        slug: params.slug,
        name: params.name,
        industryTemplate: params.industryTemplate,
        timezone: TIMEZONE,
        currency: "INR",
        roundingRule: "HALF_UP",
        isSynthetic: true,
      },
    });

    const allCaps = [
      "employee_portal",
      "shifts",
      "geofence",
      "breaks",
      "kiosk",
      "field_sales",
      "leave",
      "expenses",
      "payroll",
    ] as const;

    await tx.organizationCapability.createMany({
      data: allCaps.map((key) => ({
        id: randomUUID(),
        organizationId: orgId,
        capabilityKey: key,
        enabled: true,
      })),
    });

    await tx.policyVersion.create({
      data: {
        id: randomUUID(),
        organizationId: orgId,
        domain: "ATTENDANCE",
        scopeType: "ORGANIZATION",
        scopeId: null,
        name: `${templateDef.label} Demo Default`,
        version: 1,
        status: "PUBLISHED",
        effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
        effectiveTo: null,
        rules: {
          ...templateDef.defaultAttendanceRules,
          geofenceRadiusMeters: 50,
          maxAcceptableAccuracyMeters: 50,
          permittedAttendanceMethods: ["GEOFENCE", "KIOSK"],
          allowRemoteAttendance: false,
        },
        authorUserId: params.ownerUserId,
        publishedByUserId: params.ownerUserId,
        publishedAt: new Date(),
      },
    });

    await tx.organizationMembership.create({
      data: {
        id: randomUUID(),
        organizationId: orgId,
        userId: params.ownerUserId,
        role: "OWNER",
        workplaceId: null,
        status: "ACTIVE",
      },
    });

    return org;
  });

  // Set default active org on owner session isn't needed here; login picks active membership.
  return created;
}

async function ensureMembership(
  prisma: PrismaClient,
  orgId: string,
  userId: string,
  role: "OWNER" | "ADMIN" | "MANAGER" | "EMPLOYEE",
  workplaceId: string | null,
) {
  await withTenantContext(prisma, orgId, async (tx) => {
    await tx.organizationMembership.upsert({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      create: {
        id: randomUUID(),
        organizationId: orgId,
        userId,
        role,
        workplaceId,
        status: "ACTIVE",
      },
      update: { role, workplaceId, status: "ACTIVE" },
    });
  });
}

async function ensureEmployeeRecord(
  prisma: PrismaClient,
  ownerActor: ActorScope,
  params: {
    code: string;
    fullName: string;
    email: string;
    userId?: string;
    primaryWorkplaceId: string;
    departmentId?: string | null;
    employmentType?: "FULL_TIME" | "PART_TIME";
  },
) {
  const existing = await withTenantContext(prisma, ownerActor.organizationId, (tx) =>
    tx.employee.findFirst({
      where: {
        organizationId: ownerActor.organizationId,
        employeeCode: params.code,
      },
    }),
  );
  if (existing) {
    if (params.userId && existing.userId !== params.userId) {
      await withTenantContext(prisma, ownerActor.organizationId, (tx) =>
        tx.employee.update({
          where: { id: existing.id },
          data: { userId: params.userId },
        }),
      );
    }
    return existing;
  }

  const created = await createEmployee(prisma, ownerActor, {
    employeeCode: params.code,
    fullName: params.fullName,
    email: params.email,
    employmentType: params.employmentType ?? "FULL_TIME",
    primaryWorkplaceId: params.primaryWorkplaceId,
    departmentId: params.departmentId ?? null,
    joinDate: "2026-01-15",
  });

  if (params.userId) {
    await withTenantContext(prisma, ownerActor.organizationId, (tx) =>
      tx.employee.update({
        where: { id: created.id },
        data: { userId: params.userId },
      }),
    );
  }
  return created;
}

const REQUIRED_DEMO_TABLES = [
  "organizations",
  "workplaces",
  "employees",
  "policy_versions",
  "shift_templates",
  "branch_holidays",
  "rosters",
  "shift_assignment_revisions",
  "attendance_sessions",
  "attendance_punch_events",
  "attendance_review_requests",
  "attendance_break_events",
  "attendance_adjustments",
  "attendance_daily_records",
  "leave_types",
  "leave_requests",
  "leave_ledger_entries",
  "device_registrations",
  "device_secret_routes",
  "employee_credentials",
  "pos_integration_mappings",
  "pos_employee_mappings",
  "pos_sync_events",
  "employee_pay_rates",
  "employee_financial_ledger_entries",
  "payroll_runs",
  "payroll_run_revisions",
  "payroll_statements",
  "payroll_corrections",
  "field_territories",
  "field_sites",
  "field_visits",
  "field_visit_events",
] as const;

async function assertDemoDatabaseAndMigrations(
  prisma: PrismaClient,
): Promise<string> {
  // 1. Verify the actual connected PostgreSQL database name (never trust URL parsing alone).
  const dbRows = await prisma.$queryRaw<Array<{ db_name: string }>>`
    SELECT current_database() AS db_name
  `;
  const connectedDb = dbRows[0]?.db_name ?? "(unknown)";
  if (connectedDb !== EXPECTED_DEMO_DB) {
    throw new Error(
      `ABORT: Demo seed refused to write to database "${connectedDb}". ` +
        `Demo commands must target "${EXPECTED_DEMO_DB}". ` +
        `Run with:\n  DATABASE_URL="postgresql://app_runtime:app_runtime_local@localhost:5432/${EXPECTED_DEMO_DB}?schema=public" pnpm demo:seed`,
    );
  }

  // 2. Verify all required tables exist.
  const tableRows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  `;
  const existingTables = new Set(tableRows.map((r) => r.tablename));
  const missingTables = REQUIRED_DEMO_TABLES.filter(
    (t) => !existingTables.has(t),
  );
  if (missingTables.length > 0) {
    throw new Error(
      `ABORT: Database "${connectedDb}" is missing required tables: ${missingTables.join(", ")}. ` +
        `Apply migrations first using MIGRATION_DATABASE_URL:\n` +
        `  DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/${EXPECTED_DEMO_DB}?schema=public" pnpm db:migrate`,
    );
  }

  // 3. Verify every checked-in Prisma migration directory is applied cleanly.
  const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
  if (existsSync(migrationsDir)) {
    const expectedMigrations = readdirSync(migrationsDir, {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    if (!existingTables.has("_prisma_migrations")) {
      throw new Error(
        `ABORT: Database "${connectedDb}" does not have "_prisma_migrations". ` +
          `Apply migrations first:\n` +
          `  DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/${EXPECTED_DEMO_DB}?schema=public" pnpm db:migrate`,
      );
    }

    const appliedRows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    `;
    const appliedSet = new Set(appliedRows.map((r) => r.migration_name));
    const missingMigrations = expectedMigrations.filter(
      (name) => !appliedSet.has(name),
    );
    if (missingMigrations.length > 0) {
      throw new Error(
        `ABORT: Database "${connectedDb}" is missing migrations: ${missingMigrations.join(", ")}. ` +
          `Apply migrations first:\n` +
          `  DATABASE_URL="postgresql://app_migrator:app_migrator_local@localhost:5432/${EXPECTED_DEMO_DB}?schema=public" pnpm db:migrate`,
      );
    }
  }

  return connectedDb;
}

async function main() {
  const prisma = new PrismaClient();

  try {
    const dbName = await assertDemoDatabaseAndMigrations(prisma);

    const existingPasswords = loadExistingPasswords();
    const passwords: Record<string, string> = {};
    const userIds: Record<string, string> = {};

    for (const spec of ACCOUNT_SPECS) {
      const pw = existingPasswords[spec.email] ?? generateLocalPassword();
      passwords[spec.email] = pw;
      userIds[spec.key] = await ensureAuthUser(prisma, spec, pw);
    }

    // --- Organization 1: Brightleaf Coffee & Bistro ---
    const org1 = await ensureOrganization(prisma, {
      id: DEMO_ORG_1_ID,
      slug: DEMO_ORG_1_SLUG,
      name: "Brightleaf Coffee & Bistro",
      industryTemplate: "HOSPITALITY",
      ownerUserId: userIds.owner!,
    });

    const ownerActor1: ActorScope = {
      userId: userIds.owner!,
      organizationId: org1.id,
      role: "OWNER",
      workplaceId: null,
    };

    await updateOrganizationCapabilities(prisma, ownerActor1, {
      capabilities: [
        { key: "shifts", enabled: true },
        { key: "geofence", enabled: true },
        { key: "employee_portal", enabled: true },
      ],
    });

    const workplaces1 = await withTenantContext(prisma, org1.id, (tx) =>
      tx.workplace.findMany({ where: { organizationId: org1.id } }),
    );
    let roastery = workplaces1.find((w) => w.code === "ROAST");
    if (!roastery) {
      roastery = await createConfiguredWorkplace(prisma, ownerActor1, {
        code: "ROAST",
        name: "Central Roastery",
        type: "OFFICE",
        timezone: TIMEZONE,
        geofenceRadiusMeters: ROASTERY_COORDS.radius,
        latitude: ROASTERY_COORDS.latitude,
        longitude: ROASTERY_COORDS.longitude,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["GEOFENCE", "KIOSK"],
      });
    }
    let airport = workplaces1.find((w) => w.code === "AIRPORT");
    if (!airport) {
      airport = await createConfiguredWorkplace(prisma, ownerActor1, {
        code: "AIRPORT",
        name: "Airport Kiosk",
        type: "RETAIL_BRANCH",
        timezone: TIMEZONE,
        geofenceRadiusMeters: AIRPORT_COORDS.radius,
        latitude: AIRPORT_COORDS.latitude,
        longitude: AIRPORT_COORDS.longitude,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["GEOFENCE", "KIOSK"],
      });
    }

    // Departments
    const depts = await withTenantContext(prisma, org1.id, (tx) =>
      tx.department.findMany({ where: { organizationId: org1.id } }),
    );
    const barDept =
      depts.find((d) => d.code === "BAR") ??
      (await createDepartment(prisma, ownerActor1, {
        code: "BAR",
        name: "Bar & Floor",
      }));
    const nightDept =
      depts.find((d) => d.code === "NIGHT") ??
      (await createDepartment(prisma, ownerActor1, {
        code: "NIGHT",
        name: "Night Operations",
      }));

    // Memberships
    await ensureMembership(prisma, org1.id, userIds.admin!, "ADMIN", null);
    await ensureMembership(prisma, org1.id, userIds.manager!, "MANAGER", roastery.id);
    await ensureMembership(prisma, org1.id, userIds.employee_regular!, "EMPLOYEE", roastery.id);
    await ensureMembership(prisma, org1.id, userIds.employee_overnight!, "EMPLOYEE", roastery.id);
    await ensureMembership(prisma, org1.id, userIds.employee_other_branch!, "EMPLOYEE", airport.id);

    // Employees
    const empAnanya = await ensureEmployeeRecord(prisma, ownerActor1, {
      code: "BL-001",
      fullName: "Ananya Nair",
      email: "ananya@brightleaf.demo.local",
      userId: userIds.employee_regular!,
      primaryWorkplaceId: roastery.id,
      departmentId: barDept.id,
    });
    const empVikram = await ensureEmployeeRecord(prisma, ownerActor1, {
      code: "BL-002",
      fullName: "Vikram Rao",
      email: "vikram@brightleaf.demo.local",
      userId: userIds.employee_overnight!,
      primaryWorkplaceId: roastery.id,
      departmentId: nightDept.id,
    });
    const empMeera = await ensureEmployeeRecord(prisma, ownerActor1, {
      code: "BL-003",
      fullName: "Meera Iyer",
      email: "meera@brightleaf.demo.local",
      userId: userIds.employee_other_branch!,
      primaryWorkplaceId: airport.id,
      departmentId: barDept.id,
    });
    const empKabir = await ensureEmployeeRecord(prisma, ownerActor1, {
      code: "BL-004",
      fullName: "Kabir Verma",
      email: "kabir.demo@brightleaf.demo.local",
      primaryWorkplaceId: roastery.id,
      departmentId: barDept.id,
    });

    // Authorize Airport Kiosk as alternate workplace for Ananya
    const existingAlt = await withTenantContext(prisma, org1.id, (tx) =>
      tx.employeeAlternateWorkplace.findFirst({
        where: {
          organizationId: org1.id,
          employeeId: empAnanya.id,
          workplaceId: airport!.id,
        },
      }),
    );
    if (!existingAlt) {
      await assignAlternateWorkplace(prisma, ownerActor1, {
        employeeId: empAnanya.id,
        workplaceId: airport.id,
        reason: "Cross-branch cover shifts",
      });
    }

    // Shift templates
    const existingTpls = await withTenantContext(prisma, org1.id, (tx) =>
      tx.shiftTemplate.findMany({ where: { organizationId: org1.id } }),
    );
    const mornTpl =
      existingTpls.find((t) => t.code === "MORN") ??
      (await createShiftTemplate(prisma, ownerActor1, {
        code: "MORN",
        name: "Morning",
        shiftType: "FIXED",
        startTime: "09:00",
        endTime: "17:00",
        minimumHeadcount: 1,
        breakMinutes: 30,
        color: "teal",
      }));
    const eveTpl =
      existingTpls.find((t) => t.code === "EVE") ??
      (await createShiftTemplate(prisma, ownerActor1, {
        code: "EVE",
        name: "Evening",
        shiftType: "FIXED",
        startTime: "14:00",
        endTime: "22:00",
        minimumHeadcount: 1,
        breakMinutes: 30,
        color: "blue",
      }));
    const nightTpl =
      existingTpls.find((t) => t.code === "NIGHT") ??
      (await createShiftTemplate(prisma, ownerActor1, {
        code: "NIGHT",
        name: "Night",
        shiftType: "OVERNIGHT",
        startTime: "22:00",
        endTime: "06:00",
        minimumHeadcount: 1,
        breakMinutes: 30,
        color: "violet",
      }));

    // Published roster covering yesterday -> today + 7 days (refreshed cleanly on --refresh-dates!)
    const todayIso = utcToLocalIsoDate(new Date(), TIMEZONE);
    const yesterdayIso = addDaysIso(todayIso, -1);
    const endIso = addDaysIso(todayIso, 7);
    const rosterName = `Demo Schedule (${todayIso})`;

    const existingRoster = await withTenantContext(prisma, org1.id, (tx) =>
      tx.roster.findFirst({
        where: {
          organizationId: org1.id,
          workplaceId: roastery!.id,
          name: rosterName,
        },
      }),
    );

    if (!existingRoster || isRefreshDates) {
      let rosterId = existingRoster?.id;
      if (!rosterId) {
        const roster = await createRoster(prisma, ownerActor1, {
          workplaceId: roastery.id,
          name: rosterName,
          startDate: yesterdayIso,
          endDate: endIso,
        });
        rosterId = roster.id;
      }

      // Clear & populate only when newly created or explicitly refreshing dates
      if (!existingRoster) {
        for (let offset = -1; offset <= 7; offset += 1) {
          const d = addDaysIso(todayIso, offset);
          // Ananya: Morning shift today & weekdays, weekly off on day +3
          await upsertShiftAssignment(prisma, ownerActor1, rosterId, {
            employeeId: empAnanya.id,
            workDate: d,
            kind: offset === 3 ? "WEEKLY_OFF" : "SHIFT",
            shiftTemplateId: offset === 3 ? null : mornTpl.id,
            replaceExistingForDay: true,
          });
          // Vikram: Overnight shift today & days -1, +1, +2; day off on +4
          await upsertShiftAssignment(prisma, ownerActor1, rosterId, {
            employeeId: empVikram.id,
            workDate: d,
            kind: offset === 4 ? "WEEKLY_OFF" : "SHIFT",
            shiftTemplateId: offset === 4 ? null : nightTpl.id,
            replaceExistingForDay: true,
          });
          // Kabir: Evening shift for coverage & review history
          await upsertShiftAssignment(prisma, ownerActor1, rosterId, {
            employeeId: empKabir.id,
            workDate: d,
            kind: offset === 5 ? "WEEKLY_OFF" : "SHIFT",
            shiftTemplateId: offset === 5 ? null : eveTpl.id,
            replaceExistingForDay: true,
          });
        }
        await publishRoster(prisma, ownerActor1, rosterId, {
          acknowledgeWarnings: true,
          notes: "Seeded local demo schedule",
        });
      }
    }

    // Airport Kiosk roster for Meera (other-branch access check)
    const airportRosterName = `Airport Demo Schedule (${todayIso})`;
    const existingAirportRoster = await withTenantContext(prisma, org1.id, (tx) =>
      tx.roster.findFirst({
        where: {
          organizationId: org1.id,
          workplaceId: airport!.id,
          name: airportRosterName,
        },
      }),
    );
    if (!existingAirportRoster) {
      const ar = await createRoster(prisma, ownerActor1, {
        workplaceId: airport.id,
        name: airportRosterName,
        startDate: yesterdayIso,
        endDate: endIso,
      });
      await upsertShiftAssignment(prisma, ownerActor1, ar.id, {
        employeeId: empMeera.id,
        workDate: todayIso,
        kind: "SHIFT",
        shiftTemplateId: mornTpl.id,
        replaceExistingForDay: true,
      });
      await publishRoster(prisma, ownerActor1, ar.id, {
        acknowledgeWarnings: true,
      });
    }

    // Seed attendance history: completed yesterday punches + 2 pending manager reviews
    // (Leaves Ananya with NO open session today so she is ready for a fresh clock-in!)
    await withTenantContext(prisma, org1.id, async (tx) => {
      const existingHistory = await tx.attendancePunchEvent.findFirst({
        where: { organizationId: org1.id, clientEventId: "demo-seed-ananya-yest-in" },
      });
      if (!existingHistory) {
        const yInAt = localDateTimeToUtc(yesterdayIso, "09:02", TIMEZONE);
        const yOutAt = localDateTimeToUtc(yesterdayIso, "17:04", TIMEZONE);
        const sessId = randomUUID();
        const inId = randomUUID();
        const outId = randomUUID();
        await tx.attendanceSession.create({
          data: {
            id: sessId,
            organizationId: org1.id,
            employeeId: empAnanya.id,
            workplaceId: roastery!.id,
            workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
            timezone: TIMEZONE,
            status: "CLOSED",
            clockInEventId: inId,
            clockInAt: yInAt,
            clockOutEventId: outId,
            clockOutAt: yOutAt,
          },
        });
        await tx.attendancePunchEvent.createMany({
          data: [
            {
              id: inId,
              organizationId: org1.id,
              sessionId: sessId,
              employeeId: empAnanya.id,
              clientEventId: "demo-seed-ananya-yest-in",
              direction: "CLOCK_IN",
              method: "GEOFENCE",
              punchedAt: yInAt,
              workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
              timezone: TIMEZONE,
              scheduledWorkplaceId: roastery!.id,
              matchedWorkplaceId: roastery!.id,
              locationStatus: "CAPTURED",
              latitude: ROASTERY_COORDS.latitude,
              longitude: ROASTERY_COORDS.longitude,
              accuracyMeters: 12,
              distanceMeters: 6,
              geofenceRadiusMeters: 50,
              maxAccuracyMeters: 50,
              geofenceDecision: "ACCEPTED_INSIDE",
              punchStatus: "RECORDED",
              decisionReason: "Recorded at Central Roastery (6 m from center, ±12 m accuracy, 50 m area).",
            },
            {
              id: outId,
              organizationId: org1.id,
              sessionId: sessId,
              employeeId: empAnanya.id,
              clientEventId: "demo-seed-ananya-yest-out",
              direction: "CLOCK_OUT",
              method: "GEOFENCE",
              punchedAt: yOutAt,
              workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
              timezone: TIMEZONE,
              scheduledWorkplaceId: roastery!.id,
              matchedWorkplaceId: roastery!.id,
              locationStatus: "CAPTURED",
              latitude: ROASTERY_COORDS.latitude,
              longitude: ROASTERY_COORDS.longitude,
              accuracyMeters: 14,
              distanceMeters: 8,
              geofenceRadiusMeters: 50,
              maxAccuracyMeters: 50,
              geofenceDecision: "ACCEPTED_INSIDE",
              punchStatus: "RECORDED",
              decisionReason: "Recorded at Central Roastery (8 m from center, ±14 m accuracy, 50 m area).",
            },
          ],
        });
      }

      // Pending uncertain-location punch for Kabir at Central Roastery
      const existingUncertain = await tx.attendancePunchEvent.findFirst({
        where: { organizationId: org1.id, clientEventId: "demo-seed-kabir-uncertain" },
      });
      if (!existingUncertain) {
        const uAt = localDateTimeToUtc(yesterdayIso, "14:05", TIMEZONE);
        const uSessId = randomUUID();
        const uEventId = randomUUID();
        await tx.attendanceSession.create({
          data: {
            id: uSessId,
            organizationId: org1.id,
            employeeId: empKabir.id,
            workplaceId: roastery!.id,
            workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
            timezone: TIMEZONE,
            status: "NEEDS_REVIEW",
            clockInEventId: uEventId,
            clockInAt: uAt,
            hasPendingReview: true,
          },
        });
        await tx.attendancePunchEvent.create({
          data: {
            id: uEventId,
            organizationId: org1.id,
            sessionId: uSessId,
            employeeId: empKabir.id,
            clientEventId: "demo-seed-kabir-uncertain",
            direction: "CLOCK_IN",
            method: "GEOFENCE",
            punchedAt: uAt,
            workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
            timezone: TIMEZONE,
            scheduledWorkplaceId: roastery!.id,
            matchedWorkplaceId: roastery!.id,
            locationStatus: "CAPTURED",
            latitude: 12.97195,
            longitude: 77.5948,
            accuracyMeters: 35,
            distanceMeters: 44,
            geofenceRadiusMeters: 50,
            maxAccuracyMeters: 50,
            geofenceDecision: "NEEDS_REVIEW",
            punchStatus: "NEEDS_REVIEW",
            decisionReason:
              "You're right near the edge of Central Roastery (44 m away, ±35 m accuracy vs 50 m area). Saved for manager review.",
          },
        });
        await tx.attendanceReviewRequest.create({
          data: {
            id: randomUUID(),
            organizationId: org1.id,
            employeeId: empKabir.id,
            workplaceId: roastery!.id,
            sessionId: uSessId,
            punchEventId: uEventId,
            workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
            requestType: "LOCATION_REVIEW",
            requestedTimeUtc: uAt,
            employeeNote: "GPS drifted slightly near the patio entrance during check-in.",
            status: "PENDING",
          },
        });
      }

      // Pending missed-punch request for Vikram at Central Roastery
      const existingMissed = await tx.attendanceReviewRequest.findFirst({
        where: {
          organizationId: org1.id,
          employeeId: empVikram.id,
          requestType: "MISSED_CLOCK_OUT",
        },
      });
      if (!existingMissed) {
        await tx.attendanceReviewRequest.create({
          data: {
            id: randomUUID(),
            organizationId: org1.id,
            employeeId: empVikram.id,
            workplaceId: roastery!.id,
            workDate: new Date(`${yesterdayIso}T00:00:00.000Z`),
            requestType: "MISSED_CLOCK_OUT",
            requestedTimeUtc: localDateTimeToUtc(todayIso, "06:00", TIMEZONE),
            employeeNote: "Phone battery died right before clocking out from the night shift.",
            status: "PENDING",
          },
        });
      }
    });

    // Seed repeatable Phase 6 break, grace, overnight, unfinished break, and OT scenarios
    await seedPhase6DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      ownerUserId: userIds.owner!,
      empAnanyaId: empAnanya.id,
      empVikramId: empVikram.id,
      empKabirId: empKabir.id,
      todayIso,
      barDeptId: barDept.id,
    });

    // Seed repeatable Phase 7 leave types, balances, ledger history, partial-shift leave, and pending/approved requests
    await seedPhase7DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      airportId: airport.id,
      barDeptId: barDept.id,
      ownerUserId: userIds.owner!,
      empAnanyaId: empAnanya.id,
      empVikramId: empVikram.id,
      empMeeraId: empMeera.id,
      empKabirId: empKabir.id,
      todayIso,
    });

    // Seed repeatable Phase 8 Central Roastery kiosk, local PINs/badges, and Sandbox POS mappings
    await seedPhase8DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      empAnanyaId: empAnanya.id,
      empVikramId: empVikram.id,
      empKabirId: empKabir.id,
    });

    // Seed repeatable Phase 9 pay rates, mid-month change, OT, advance, reimbursement, and partial payment
    await seedPhase9DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      ownerUserId: userIds.owner!,
      empAnanyaId: empAnanya.id,
      empKabirId: empKabir.id,
    });

    // Seed repeatable Phase 10 closed run (Nov 2026 Airport Kiosk) & ready-to-review run (Jan 2027)
    await seedPhase10DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      airportId: airport.id,
      ownerUserId: userIds.owner!,
      empVikramId: empVikram.id,
      empMeeraId: empMeera.id,
      empAnanyaId: empAnanya.id,
      managerUserId: userIds.manager!,
      barDeptId: barDept.id,
    });

    // Seed repeatable Phase 11 Field Rep login, territories, customer sites, and visits
    await seedPhase11DemoScenarios(prisma, {
      orgId: org1.id,
      roasteryId: roastery.id,
      airportId: airport.id,
      ownerUserId: userIds.owner!,
      fieldRepUserId: userIds.field_rep!,
      empMeeraId: empMeera.id,
      barDeptId: barDept.id,
      todayIso,
    });

    // --- Organization 2: Brightleaf Retail Studio (for org switcher & separation) ---
    const org2 = await ensureOrganization(prisma, {
      id: DEMO_ORG_2_ID,
      slug: DEMO_ORG_2_SLUG,
      name: "Brightleaf Retail Studio",
      industryTemplate: "RETAIL",
      ownerUserId: userIds.owner!,
    });
    const ownerActor2: ActorScope = {
      userId: userIds.owner!,
      organizationId: org2.id,
      role: "OWNER",
      workplaceId: null,
    };
    const wps2 = await withTenantContext(prisma, org2.id, (tx) =>
      tx.workplace.findMany({ where: { organizationId: org2.id } }),
    );
    const indiranagar =
      wps2.find((w) => w.code === "INDR") ??
      (await createConfiguredWorkplace(prisma, ownerActor2, {
        code: "INDR",
        name: "Indiranagar Shop",
        type: "RETAIL_BRANCH",
        timezone: TIMEZONE,
        geofenceRadiusMeters: INDIRANAGAR_COORDS.radius,
        latitude: INDIRANAGAR_COORDS.latitude,
        longitude: INDIRANAGAR_COORDS.longitude,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["GEOFENCE", "KIOSK"],
      }));
    await ensureEmployeeRecord(prisma, ownerActor2, {
      code: "RS-001",
      fullName: "Karan Mehta",
      email: "karan.retail@brightleaf.demo.local",
      primaryWorkplaceId: indiranagar.id,
    });

    // Write untracked local credentials handoff file (never printed to stdout!)
    writeCredentialsFile(passwords, dbName);
    appendOrReplaceFieldSection();

    console.log(`Demo seed complete for database "${dbName}".`);
    console.log(`Organizations: Brightleaf Coffee & Bistro, Brightleaf Retail Studio`);
    console.log(`Accounts provisioned via Better Auth: ${ACCOUNT_SPECS.length}`);
    console.log(`Today's published roster date: ${todayIso} (${TIMEZONE})`);
    console.log(`Credentials saved locally (untracked): ${CREDS_PATH}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
