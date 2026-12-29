import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  listAttendanceHistoryForActor,
  listAttendanceReviewQueue,
  reviewAttendanceRequest,
  submitEmployeePunch,
} from "@/modules/attendance/service";
import type { ActorScope } from "@/modules/auth/permissions";
import { createEmployee } from "@/modules/directory/service";
import {
  createOrganizationWithOwner,
  updateOrganizationCapabilities,
} from "@/modules/organizations/service";
import {
  createRoster,
  createShiftTemplate,
  publishRoster,
  upsertShiftAssignment,
} from "@/modules/rosters/service";
import { localDateTimeToUtc } from "@/modules/rosters/time";
import {
  createConfiguredWorkplace,
  assignAlternateWorkplace,
} from "@/modules/workplaces/service";

const prisma = new PrismaClient();

describe("Phase 5 integration: attendance punches, geofencing, idempotency, overnight clock-out, and scoped reviews", () => {
  const orgIds: string[] = [];
  const userIds: string[] = [];

  let orgId: string;
  let ownerActor: ActorScope;
  let mgrAActor: ActorScope;
  let empAActor: ActorScope;
  let empNightActor: ActorScope;
  let branchAId: string;
  let branchBId: string;
  let empBId: string;

  beforeAll(async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const makeUser = async (tag: string) => {
      const u = await prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p5-${tag}-${suffix}@test.invalid`,
          displayName: `P5 ${tag}`,
          emailVerified: true,
          isSynthetic: true,
        },
      });
      userIds.push(u.id);
      return u;
    };

    const ownerUser = await makeUser("owner");
    const mgrUser = await makeUser("mgr");
    const empAUser = await makeUser("empa");
    const empNightUser = await makeUser("night");
    const empBUser = await makeUser("empb");

    const ownerSess = await prisma.authSession.create({
      data: {
        id: randomUUID(),
        userId: ownerUser.id,
        token: `tok-p5-${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: `P5 Cafe ${suffix}`,
        slug: `p5-cafe-${suffix}`,
        industryTemplate: "HOSPITALITY",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: ownerUser.id, sessionId: ownerSess.id },
    );
    orgId = org.id;
    orgIds.push(orgId);

    ownerActor = {
      userId: ownerUser.id,
      organizationId: orgId,
      role: "OWNER",
      workplaceId: null,
    };

    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [
        { key: "shifts", enabled: true },
        { key: "geofence", enabled: true },
      ],
    });

    const wpA = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-A",
      name: "Main Cafe",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.9716,
      longitude: 77.5946,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    const wpB = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-B",
      name: "Airport Stand",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 75,
      latitude: 13.1986,
      longitude: 77.7066,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    branchAId = wpA.id;
    branchBId = wpB.id;

    mgrAActor = {
      userId: mgrUser.id,
      organizationId: orgId,
      role: "MANAGER",
      workplaceId: branchAId,
    };

    const empA = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-A",
      fullName: "Alpha Regular",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-12-01",
    });
    const empNight = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-N",
      fullName: "Night Staff",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-12-01",
    });
    const empB = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-B",
      fullName: "Beta Other",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchBId,
      joinDate: "2026-12-01",
    });
    empBId = empB.id;

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${orgId}, true)`;
      await tx.employee.update({ where: { id: empA.id }, data: { userId: empAUser.id } });
      await tx.employee.update({ where: { id: empNight.id }, data: { userId: empNightUser.id } });
      await tx.employee.update({ where: { id: empB.id }, data: { userId: empBUser.id } });
    });

    empAActor = { userId: empAUser.id, organizationId: orgId, role: "EMPLOYEE", workplaceId: branchAId };
    empNightActor = { userId: empNightUser.id, organizationId: orgId, role: "EMPLOYEE", workplaceId: branchAId };

    await assignAlternateWorkplace(prisma, ownerActor, {
      employeeId: empA.id,
      workplaceId: branchBId,
      reason: "Cover shifts",
    });

    const morn = await createShiftTemplate(prisma, ownerActor, {
      code: "MORN",
      name: "Morning",
      shiftType: "FIXED",
      startTime: "09:00",
      endTime: "17:00",
      minimumHeadcount: 1,
      breakMinutes: 30,
      color: "teal",
    });
    const night = await createShiftTemplate(prisma, ownerActor, {
      code: "NIGHT",
      name: "Night",
      shiftType: "OVERNIGHT",
      startTime: "22:00",
      endTime: "06:00",
      minimumHeadcount: 1,
      breakMinutes: 30,
      color: "violet",
    });

    const rosterA = await createRoster(prisma, ownerActor, {
      workplaceId: branchAId,
      name: "P5 Roster",
      startDate: "2027-01-04",
      endDate: "2027-01-10",
    });
    await upsertShiftAssignment(prisma, ownerActor, rosterA.id, {
      employeeId: empA.id,
      workDate: "2027-01-05",
      kind: "SHIFT",
      shiftTemplateId: morn.id,
      replaceExistingForDay: true,
    });
    await upsertShiftAssignment(prisma, ownerActor, rosterA.id, {
      employeeId: empNight.id,
      workDate: "2027-01-05",
      kind: "SHIFT",
      shiftTemplateId: night.id,
      replaceExistingForDay: true,
    });
    await publishRoster(prisma, ownerActor, rosterA.id, { acknowledgeWarnings: true });
  });

  afterAll(async () => {
    for (const id of orgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    for (const id of userIds) {
      await prisma.userAccount.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it("handles idempotency, concurrency, alternate site, outside rejection, overnight clock-out, immutable review, branch scope & capability enforcement", async () => {
    const nineAm = localDateTimeToUtc("2027-01-05", "09:01", "Asia/Kolkata");
    const fivePm = localDateTimeToUtc("2027-01-05", "17:02", "Asia/Kolkata");

    // 1. Clearly outside rejected without opening a session
    const outRes = await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: "evt-outside-1",
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.98,
        longitude: 77.6,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      nineAm,
    );
    expect(outRes.event.punchStatus).toBe("REJECTED");
    expect(outRes.event.geofenceDecision).toBe("OUTSIDE_GEOFENCE");
    expect(outRes.session).toBeNull();

    // 2. Clearly inside accepted + double-tap idempotency
    const in1 = await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: "evt-inside-1",
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      nineAm,
    );
    expect(in1.deduplicated).toBe(false);
    expect(in1.event.punchStatus).toBe("RECORDED");
    expect(in1.event.geofenceDecision).toBe("ACCEPTED_INSIDE");

    const retry = await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: "evt-inside-1",
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      nineAm,
    );
    expect(retry.deduplicated).toBe(true);
    expect(retry.event.id).toBe(in1.event.id);

    // 3. Concurrent second clock-in with new event ID rejected (session already OPEN)
    await expect(
      submitEmployeePunch(
        prisma,
        empAActor,
        {
          clientEventId: "evt-dup-open",
          direction: "CLOCK_IN",
          method: "GEOFENCE",
          locationStatus: "CAPTURED",
          latitude: 12.9716,
          longitude: 77.5946,
          accuracyMeters: 10,
          isSimulatedLocation: true,
        },
        undefined,
        nineAm,
      ),
    ).rejects.toThrow(/already clocked in/i);

    // 4. Clock out at approved alternate workplace (Airport Stand)
    const outAlt = await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: "evt-alt-out",
        direction: "CLOCK_OUT",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 13.1986,
        longitude: 77.7066,
        accuracyMeters: 12,
        isSimulatedLocation: true,
      },
      undefined,
      fivePm,
    );
    expect(outAlt.event.punchStatus).toBe("RECORDED");
    expect(outAlt.event.geofenceDecision).toBe("ACCEPTED_ALTERNATE");
    expect(outAlt.session?.status).toBe("CLOSED");

    // 5. Overnight shift: clock in Jan 5 22:00 IST, clock out Jan 6 06:05 IST -> attaches to Jan 5 session!
    const nightIn = await submitEmployeePunch(
      prisma,
      empNightActor,
      {
        clientEventId: "evt-night-in",
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "PERMISSION_DENIED",
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2027-01-05", "22:00", "Asia/Kolkata"),
    );
    expect(nightIn.event.punchStatus).toBe("NEEDS_REVIEW");
    expect(nightIn.event.workDate.toISOString().slice(0, 10)).toBe("2027-01-05");

    const nightOut = await submitEmployeePunch(
      prisma,
      empNightActor,
      {
        clientEventId: "evt-night-out",
        direction: "CLOCK_OUT",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2027-01-06", "06:05", "Asia/Kolkata"),
    );
    expect(nightOut.event.sessionId).toBe(nightIn.event.sessionId);
    expect(nightOut.event.workDate.toISOString().slice(0, 10)).toBe("2027-01-05");

    // 6. Manager A reviews the pending location review WITHOUT mutating original punch event
    const queue = await listAttendanceReviewQueue(prisma, mgrAActor);
    expect(queue.length).toBeGreaterThanOrEqual(1);
    const req = queue[0]!;
    await reviewAttendanceRequest(prisma, mgrAActor, req.id, {
      decision: "APPROVE",
      decisionNote: "Confirmed on duty by shift lead",
    });

    const originalAfter = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${orgId}, true)`;
      return tx.attendancePunchEvent.findUnique({ where: { id: nightIn.event.id } });
    });
    expect(originalAfter?.punchStatus).toBe("NEEDS_REVIEW");
    expect(originalAfter?.locationStatus).toBe("PERMISSION_DENIED");

    // 7. Branch A manager cannot see Branch B employee history
    const mgrHistB = await listAttendanceHistoryForActor(prisma, mgrAActor, {
      employeeId: empBId,
    });
    expect(mgrHistB).toHaveLength(0);

    // 8. Disabling geofence blocks new GEOFENCE punches while keeping history reads intact
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "geofence", enabled: false }],
    });
    await expect(
      submitEmployeePunch(
        prisma,
        empAActor,
        {
          clientEventId: "evt-cap-off",
          direction: "CLOCK_IN",
          method: "GEOFENCE",
          locationStatus: "CAPTURED",
          latitude: 12.9716,
          longitude: 77.5946,
          accuracyMeters: 10,
          isSimulatedLocation: true,
        },
        undefined,
        localDateTimeToUtc("2027-01-06", "09:00", "Asia/Kolkata"),
      ),
    ).rejects.toThrow(/disabled/i);

    const historyStillReadable = await listAttendanceHistoryForActor(prisma, ownerActor);
    expect(historyStillReadable.length).toBeGreaterThan(0);
  });
});
