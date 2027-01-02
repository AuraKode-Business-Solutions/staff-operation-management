/**
 * Repeatable Phase 11 demo setup for `staff_ops_demo`.
 *
 * Seeds cleanly without touching existing logins or Phase 5–10 data:
 * - Enables `field_sales` capability on Brightleaf Coffee & Bistro.
 * - Links dedicated Field Rep account (`fieldrep@brightleaf.demo.local`, BL-007, Central Roastery).
 * - Creates 2 territories (`Bengaluru Central` under Central Roastery, `Airport Corridor` under Airport Kiosk).
 * - Creates 3 customer sites (distinct from attendance branches) + stores demo QR token in untracked `.demo-credentials.local.md`.
 * - Creates 4 idempotent visits for today:
 *   1. Assigned (ready for check-in): Devika at Indiranagar Cafe Supply
 *   2. Completed: Devika at Koramangala Bistro Account
 *   3. Needs review: Devika at Indiranagar Cafe Supply (uncertain GPS boundary)
 *   4. Out-of-scope permission test: Meera at Airport Lounge Roasters (Airport Kiosk)
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { sha256Hex } from "../src/modules/kiosk/crypto";
import { withTenantContext } from "../src/server/tenant";

const CREDS_PATH = path.join(process.cwd(), ".demo-credentials.local.md");
const SECTION_MARKER = "## Phase 11 — Field Visits & Customer Site Coordinates";

const INDIRANAGAR_SITE = { lat: 12.9784, lon: 77.6408, radius: 75 };
const KORAMANGALA_SITE = { lat: 12.9352, lon: 77.6245, radius: 75 };
const AIRPORT_SITE = { lat: 13.1986, lon: 77.7066, radius: 75 };
const DEMO_QR_CODE = "QR-SITE-INDR2027";

function dDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export function appendOrReplaceFieldSection() {
  const base = existsSync(CREDS_PATH) ? readFileSync(CREDS_PATH, "utf8") : "";
  const idx = base.indexOf(SECTION_MARKER);
  const prefix = (idx === -1 ? base : base.slice(0, idx)).trimEnd();
  const section = `

${SECTION_MARKER}

- **Manager Field Board:** http://localhost:3000/field
- **Field Rep My Visits:** http://localhost:3000/visits
- **Indiranagar Cafe Supply QR Code:** \`${DEMO_QR_CODE}\`

| Customer Site | Territory | Latitude | Longitude | Radius | Attendance Link |
| --- | --- | --- | --- | --- | --- |
| Indiranagar Cafe Supply | Bengaluru Central | \`${INDIRANAGAR_SITE.lat}\` | \`${INDIRANAGAR_SITE.lon}\` | ${INDIRANAGAR_SITE.radius} m | Separate (visits only) |
| Koramangala Bistro Account | Bengaluru Central | \`${KORAMANGALA_SITE.lat}\` | \`${KORAMANGALA_SITE.lon}\` | ${KORAMANGALA_SITE.radius} m | Counts for attendance |
| Airport Lounge Roasters | Airport Corridor | \`${AIRPORT_SITE.lat}\` | \`${AIRPORT_SITE.lon}\` | ${AIRPORT_SITE.radius} m | Separate (out-of-scope test) |
`;
  writeFileSync(CREDS_PATH, `${prefix}${section}`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export async function seedPhase11DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    airportId: string;
    ownerUserId: string;
    fieldRepUserId: string;
    empMeeraId: string;
    barDeptId: string;
    todayIso: string;
  },
) {
  await withTenantContext(prisma, params.orgId, async (tx) => {
    // 1. Enable field_sales capability
    await tx.organizationCapability.upsert({
      where: {
        organizationId_capabilityKey: {
          organizationId: params.orgId,
          capabilityKey: "field_sales",
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        capabilityKey: "field_sales",
        enabled: true,
      },
      update: { enabled: true },
    });

    // 2. Ensure FIELD_REP membership & linked employee BL-007 (Devika Rao)
    await tx.organizationMembership.upsert({
      where: {
        organizationId_userId: {
          organizationId: params.orgId,
          userId: params.fieldRepUserId,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        userId: params.fieldRepUserId,
        role: "FIELD_REP",
        workplaceId: params.roasteryId,
        status: "ACTIVE",
      },
      update: { role: "FIELD_REP", workplaceId: params.roasteryId, status: "ACTIVE" },
    });

    let empDevika = await tx.employee.findFirst({
      where: {
        organizationId: params.orgId,
        OR: [{ employeeCode: "BL-007" }, { userId: params.fieldRepUserId }],
      },
    });
    if (!empDevika) {
      empDevika = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeCode: "BL-007",
          fullName: "Devika Rao",
          email: "fieldrep@brightleaf.demo.local",
          jobTitle: "Field Sales Rep",
          employmentType: "FULL_TIME",
          primaryWorkplaceId: params.roasteryId,
          departmentId: params.barDeptId,
          userId: params.fieldRepUserId,
          joinDate: dDate("2026-01-01"),
        },
      });
    } else if (empDevika.userId !== params.fieldRepUserId) {
      empDevika = await tx.employee.update({
        where: { id: empDevika.id },
        data: { userId: params.fieldRepUserId },
      });
    }

    // Monthly rate for Devika so My Pay works cleanly for the field rep too!
    const devikaRate = await tx.employeePayRate.findFirst({
      where: {
        organizationId: params.orgId,
        employeeId: empDevika.id,
        effectiveFrom: dDate("2026-01-01"),
      },
    });
    if (!devikaRate) {
      await tx.employeePayRate.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          employeeId: empDevika.id,
          rateType: "MONTHLY",
          amountMinor: 2_790_000n, // INR 27,900.00/mo (INR 900/day in 31-day Jan)
          currency: "INR",
          overtimeMultiplierBps: 15000,
          standardDailyMinutes: 480,
          prorationMethod: "CALENDAR_DAYS",
          roundingRule: "HALF_UP",
          effectiveFrom: dDate("2026-01-01"),
          effectiveTo: null,
          reason: "Field Sales Rep monthly salary",
          createdByUserId: params.ownerUserId,
        },
      });
    }

    // 3. Territories (scoped to branches!)
    const tCentral = await tx.fieldTerritory.upsert({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "BLR-CENTRAL" },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        workplaceId: params.roasteryId,
        code: "BLR-CENTRAL",
        name: "Bengaluru Central",
        description: "Central Roastery cafe & bistro accounts",
      },
      update: {},
    });

    const tAirport = await tx.fieldTerritory.upsert({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "BLR-AIRPORT" },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        workplaceId: params.airportId,
        code: "BLR-AIRPORT",
        name: "Airport Corridor",
        description: "Airport Kiosk lounge accounts (outside Central Roastery scope)",
      },
      update: {},
    });

    // 4. Customer Sites (distinct from attendance branches)
    const sIndir = await tx.fieldSite.upsert({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "SITE-INDR" },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        territoryId: tCentral.id,
        code: "SITE-INDR",
        name: "Indiranagar Cafe Supply",
        customerName: "Third Wave Partner Cafe",
        address: "100 Feet Road, Indiranagar, Bengaluru",
        contactName: "Raghavendra K",
        latitude: INDIRANAGAR_SITE.lat,
        longitude: INDIRANAGAR_SITE.lon,
        geofenceRadiusMeters: INDIRANAGAR_SITE.radius,
        verificationMethod: "GPS_OR_QR",
        siteQrTokenHash: sha256Hex(DEMO_QR_CODE),
        siteQrHint: DEMO_QR_CODE.slice(-4),
        countsForAttendance: false,
      },
      update: {},
    });

    const sKora = await tx.fieldSite.upsert({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "SITE-KORA" },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        territoryId: tCentral.id,
        code: "SITE-KORA",
        name: "Koramangala Bistro Account",
        customerName: "Bistro Botanica",
        address: "80 Feet Road, Koramangala, Bengaluru",
        contactName: "Nandini S",
        latitude: KORAMANGALA_SITE.lat,
        longitude: KORAMANGALA_SITE.lon,
        geofenceRadiusMeters: KORAMANGALA_SITE.radius,
        verificationMethod: "GPS",
        countsForAttendance: true,
      },
      update: {},
    });

    const sAirport = await tx.fieldSite.upsert({
      where: {
        organizationId_code: { organizationId: params.orgId, code: "SITE-AIR" },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        territoryId: tAirport.id,
        code: "SITE-AIR",
        name: "Airport Lounge Roasters",
        customerName: "Skyline Hospitality",
        address: "Kempegowda Terminal 2, Bengaluru",
        latitude: AIRPORT_SITE.lat,
        longitude: AIRPORT_SITE.lon,
        geofenceRadiusMeters: AIRPORT_SITE.radius,
        verificationMethod: "GPS",
        countsForAttendance: false,
      },
      update: {},
    });

    // 5. Four idempotent demo visits for today
    const vAssignedKey = `demo-p11-assigned-${params.todayIso}`;
    await tx.fieldVisit.upsert({
      where: {
        organizationId_idempotencyKey: {
          organizationId: params.orgId,
          idempotencyKey: vAssignedKey,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        siteId: sIndir.id,
        territoryId: tCentral.id,
        assignedEmployeeId: empDevika.id,
        workplaceId: params.roasteryId,
        scheduledDate: dDate(params.todayIso),
        windowStartLocal: "10:00",
        windowEndLocal: "11:30",
        instructions: "Confirm weekly coffee bean delivery and verify espresso grinder pressure.",
        status: "ASSIGNED",
        idempotencyKey: vAssignedKey,
        createdByUserId: params.ownerUserId,
      },
      update: {},
    });

    const vCompletedKey = `demo-p11-completed-${params.todayIso}`;
    const vComp = await tx.fieldVisit.upsert({
      where: {
        organizationId_idempotencyKey: {
          organizationId: params.orgId,
          idempotencyKey: vCompletedKey,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        siteId: sKora.id,
        territoryId: tCentral.id,
        assignedEmployeeId: empDevika.id,
        workplaceId: params.roasteryId,
        scheduledDate: dDate(params.todayIso),
        windowStartLocal: "08:30",
        windowEndLocal: "09:30",
        instructions: "Morning tasting check-in (counts toward shift attendance).",
        status: "COMPLETED",
        checkInAt: new Date(`${params.todayIso}T03:05:00.000Z`),
        checkOutAt: new Date(`${params.todayIso}T03:55:00.000Z`),
        lastEventStatus: "ACCEPTED",
        idempotencyKey: vCompletedKey,
        createdByUserId: params.ownerUserId,
      },
      update: {},
    });

    await tx.fieldVisitEvent.upsert({
      where: {
        organizationId_clientEventId: {
          organizationId: params.orgId,
          clientEventId: `${vCompletedKey}-in`,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        visitId: vComp.id,
        employeeId: empDevika.id,
        clientEventId: `${vCompletedKey}-in`,
        eventType: "CHECK_IN",
        methodUsed: "GPS",
        capturedAtUtc: new Date(`${params.todayIso}T03:05:00.000Z`),
        receivedAtUtc: new Date(`${params.todayIso}T03:05:02.000Z`),
        locationStatus: "CAPTURED",
        latitude: KORAMANGALA_SITE.lat,
        longitude: KORAMANGALA_SITE.lon,
        accuracyMeters: 12,
        distanceMeters: 6,
        geofenceRadiusMeters: KORAMANGALA_SITE.radius,
        verificationStatus: "ACCEPTED",
        decisionReason: "Recorded at Koramangala Bistro Account (6 m from center, ±12 m accuracy).",
        isSimulatedLocation: true,
      },
      update: {},
    });

    const vReviewKey = `demo-p11-review-${params.todayIso}`;
    const vRev = await tx.fieldVisit.upsert({
      where: {
        organizationId_idempotencyKey: {
          organizationId: params.orgId,
          idempotencyKey: vReviewKey,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        siteId: sIndir.id,
        territoryId: tCentral.id,
        assignedEmployeeId: empDevika.id,
        workplaceId: params.roasteryId,
        scheduledDate: dDate(params.todayIso),
        windowStartLocal: "14:00",
        windowEndLocal: "15:00",
        instructions: "Afternoon filter display setup.",
        status: "NEEDS_REVIEW",
        lastEventStatus: "NEEDS_REVIEW",
        reviewReason: "GPS signal drifted near the boundary (68 m away, ±25 m accuracy vs 75 m area).",
        idempotencyKey: vReviewKey,
        createdByUserId: params.ownerUserId,
      },
      update: {},
    });

    await tx.fieldVisitEvent.upsert({
      where: {
        organizationId_clientEventId: {
          organizationId: params.orgId,
          clientEventId: `${vReviewKey}-in`,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        visitId: vRev.id,
        employeeId: empDevika.id,
        clientEventId: `${vReviewKey}-in`,
        eventType: "CHECK_IN",
        methodUsed: "GPS",
        capturedAtUtc: new Date(`${params.todayIso}T08:32:00.000Z`),
        receivedAtUtc: new Date(`${params.todayIso}T08:32:05.000Z`),
        locationStatus: "CAPTURED",
        latitude: 12.9790,
        longitude: 77.6408,
        accuracyMeters: 25,
        distanceMeters: 68,
        geofenceRadiusMeters: INDIRANAGAR_SITE.radius,
        verificationStatus: "NEEDS_REVIEW",
        decisionReason: "GPS signal drifted near the boundary (68 m away, ±25 m accuracy vs 75 m area).",
        isSimulatedLocation: true,
        note: "Standing at parking entrance outside café.",
      },
      update: {},
    });

    // Out-of-scope visit (Airport Corridor — Priya & Devika MUST get 403!)
    const vOutScopeKey = `demo-p11-airport-${params.todayIso}`;
    await tx.fieldVisit.upsert({
      where: {
        organizationId_idempotencyKey: {
          organizationId: params.orgId,
          idempotencyKey: vOutScopeKey,
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        siteId: sAirport.id,
        territoryId: tAirport.id,
        assignedEmployeeId: params.empMeeraId,
        workplaceId: params.airportId,
        scheduledDate: dDate(params.todayIso),
        windowStartLocal: "11:00",
        windowEndLocal: "12:00",
        instructions: "Terminal 2 lounge roast inspection (out-of-scope permission test).",
        status: "ASSIGNED",
        idempotencyKey: vOutScopeKey,
        createdByUserId: params.ownerUserId,
      },
      update: {},
    });
  });
}
