import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getDailyRecordDetailForActor,
  getPayableTimeInputs,
  recalculateSessionRecord,
  recordBreakEvent,
} from "@/modules/attendance/hours-service";
import {
  createAttendanceReviewRequest,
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
  createPolicyDraft,
  publishPolicyDraft,
} from "@/modules/policies/service";
import {
  createRoster,
  createShiftTemplate,
  publishRoster,
  upsertShiftAssignment,
} from "@/modules/rosters/service";
import { localDateTimeToUtc } from "@/modules/rosters/time";
import { createConfiguredWorkplace } from "@/modules/workplaces/service";

const prisma = new PrismaClient();

describe("Phase 6 integration: breaks, recalculation, overtime approval, adjustments, and branch scope", () => {
  const orgIds: string[] = [];
  const userIds: string[] = [];

  let orgId: string;
  let ownerActor: ActorScope;
  let mgrAActor: ActorScope;
  let mgrBActor: ActorScope;
  let empActor: ActorScope;
  let branchAId: string;
  let branchBId: string;

  beforeAll(async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const makeUser = async (tag: string) => {
      const u = await prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p6-${tag}-${suffix}@test.invalid`,
          displayName: `P6 ${tag}`,
          emailVerified: true,
          isSynthetic: true,
        },
      });
      userIds.push(u.id);
      return u;
    };

    const ownerUser = await makeUser("owner");
    const mgrAUser = await makeUser("mgra");
    const mgrBUser = await makeUser("mgrb");
    const empUser = await makeUser("emp");

    const ownerSess = await prisma.authSession.create({
      data: {
        id: randomUUID(),
        userId: ownerUser.id,
        token: `tok-p6-${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: `P6 Hours ${suffix}`,
        slug: `p6-hours-${suffix}`,
        industryTemplate: "RETAIL",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: ownerUser.id, sessionId: ownerSess.id },
    );
    orgId = org.id;
    orgIds.push(orgId);

    ownerActor = { userId: ownerUser.id, organizationId: orgId, role: "OWNER", workplaceId: null };
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [
        { key: "shifts", enabled: true },
        { key: "geofence", enabled: true },
        { key: "breaks", enabled: true },
      ],
    });

    const wpA = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-A",
      name: "Branch A",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.9716,
      longitude: 77.5946,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    const wpB = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-B",
      name: "Branch B",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 13.1986,
      longitude: 77.7066,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    branchAId = wpA.id;
    branchBId = wpB.id;
    mgrAActor = { userId: mgrAUser.id, organizationId: orgId, role: "MANAGER", workplaceId: branchAId };
    mgrBActor = { userId: mgrBUser.id, organizationId: orgId, role: "MANAGER", workplaceId: branchBId };

    // Publish ACTUAL_PUNCHES org policy
    const pol = await createPolicyDraft(prisma, ownerActor, {
      domain: "ATTENDANCE",
      scopeType: "ORGANIZATION",
      scopeId: null,
      name: "Actual Breaks Policy",
      effectiveFrom: "2027-01-01",
      effectiveTo: null,
      rules: {
        breakHandlingMode: "ACTUAL_PUNCHES",
        fixedBreakMinutes: 0,
        gracePeriodMinutes: 10,
        earlyGraceMinutes: 10,
        minimumFullDayMinutes: 480,
        overtimeThresholdMinutes: 480,
      },
    });
    await publishPolicyDraft(prisma, ownerActor, pol.id, { supersedePrior: true });

    const emp = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-P6",
      fullName: "Riya Test",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-12-01",
    });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${orgId}, true)`;
      await tx.employee.update({ where: { id: emp.id }, data: { userId: empUser.id } });
    });
    empActor = { userId: empUser.id, organizationId: orgId, role: "EMPLOYEE", workplaceId: branchAId };

    const tpl = await createShiftTemplate(prisma, ownerActor, {
      code: "DAY",
      name: "Day",
      shiftType: "FIXED",
      startTime: "09:00",
      endTime: "18:00",
      minimumHeadcount: 1,
      breakMinutes: 45,
      color: "teal",
    });
    const roster = await createRoster(prisma, ownerActor, {
      workplaceId: branchAId,
      name: "P6 Roster",
      startDate: "2027-01-04",
      endDate: "2027-01-10",
    });
    await upsertShiftAssignment(prisma, ownerActor, roster.id, {
      employeeId: emp.id,
      workDate: "2027-01-05",
      kind: "SHIFT",
      shiftTemplateId: tpl.id,
      replaceExistingForDay: true,
    });
    await publishRoster(prisma, ownerActor, roster.id, { acknowledgeWarnings: true });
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

  it("tracks actual breaks idempotently, handles unclosed break correction, approves OT, enforces branch scope & keeps recalculation stable", async () => {
    // 1. Clock in at 09:00, two breaks totaling 45m, clock out at 19:30 -> 630m presence - 45m = 585m net (105m OT candidate!)
    const inRes = await submitEmployeePunch(
      prisma,
      empActor,
      {
        clientEventId: "p6-in-1",
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2027-01-05", "09:00", "Asia/Kolkata"),
    );
    const sessionId = inRes.session!.id;

    // Break 1 start + duplicate tap idempotency
    const b1s = await recordBreakEvent(
      prisma,
      empActor,
      { clientEventId: "p6-b1s", eventType: "BREAK_START" },
      undefined,
      localDateTimeToUtc("2027-01-05", "11:00", "Asia/Kolkata"),
    );
    const b1sRetry = await recordBreakEvent(
      prisma,
      empActor,
      { clientEventId: "p6-b1s", eventType: "BREAK_START" },
      undefined,
      localDateTimeToUtc("2027-01-05", "11:00", "Asia/Kolkata"),
    );
    expect(b1sRetry.deduplicated).toBe(true);
    expect(b1sRetry.breakEvent.id).toBe(b1s.breakEvent.id);

    // Repeat BREAK_START with new ID rejected while already on break
    await expect(
      recordBreakEvent(
        prisma,
        empActor,
        { clientEventId: "p6-b1s-dup", eventType: "BREAK_START" },
        undefined,
        localDateTimeToUtc("2027-01-05", "11:05", "Asia/Kolkata"),
      ),
    ).rejects.toThrow(/already on a break/i);

    await recordBreakEvent(
      prisma,
      empActor,
      { clientEventId: "p6-b1e", eventType: "BREAK_END" },
      undefined,
      localDateTimeToUtc("2027-01-05", "11:15", "Asia/Kolkata"),
    );
    // Start break 2 and intentionally leave it open before clocking out!
    await recordBreakEvent(
      prisma,
      empActor,
      { clientEventId: "p6-b2s", eventType: "BREAK_START" },
      undefined,
      localDateTimeToUtc("2027-01-05", "13:30", "Asia/Kolkata"),
    );
    const outRes = await submitEmployeePunch(
      prisma,
      empActor,
      {
        clientEventId: "p6-out-1",
        direction: "CLOCK_OUT",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2027-01-05", "19:30", "Asia/Kolkata"),
    );
    expect(outRes.dailyRecord?.status).toBe("NEEDS_REVIEW");
    expect(outRes.dailyRecord?.hasUnclosedBreak).toBe(true);
    expect(outRes.dailyRecord?.payableRegularMinutes).toBe(0);

    // 2. Branch B manager CANNOT inspect or recalculate Branch A daily record
    await expect(
      getDailyRecordDetailForActor(prisma, mgrBActor, sessionId),
    ).rejects.toThrow(/cannot view/i);
    await expect(
      recalculateSessionRecord(prisma, mgrBActor, sessionId),
    ).rejects.toThrow(/assigned branch/i);

    // 3. Employee requests BREAK_CORRECTION (45m total break) & Manager A approves
    const brReq = await createAttendanceReviewRequest(prisma, empActor, {
      requestType: "BREAK_CORRECTION",
      workDate: "2027-01-05",
      sessionId,
      requestedMinutes: 45,
      employeeNote: "Forgot to end 30m lunch break (45m total)",
    });
    await reviewAttendanceRequest(prisma, mgrAActor, brReq.id, {
      decision: "APPROVE",
      decisionNote: "Confirmed 45m total break",
    });

    const afterBreakFix = await getDailyRecordDetailForActor(
      prisma,
      ownerActor,
      sessionId,
    );
    expect(afterBreakFix.status).toBe("FINAL");
    expect(afterBreakFix.netWorkingMinutes).toBe(585);
    expect(afterBreakFix.potentialOvertimeMinutes).toBe(105);
    expect(afterBreakFix.approvedOvertimeMinutes).toBe(0);
    // Original break events preserved!
    expect(afterBreakFix.session.breakEvents).toHaveLength(3);
    expect(afterBreakFix.session.adjustments).toHaveLength(1);

    // 4. Approve 60m of the 105m OT candidate
    const otReq = await createAttendanceReviewRequest(prisma, empActor, {
      requestType: "OVERTIME_APPROVAL",
      workDate: "2027-01-05",
      sessionId,
      requestedMinutes: 60,
      employeeNote: "Approved evening rush OT",
    });
    await reviewAttendanceRequest(prisma, mgrAActor, otReq.id, {
      decision: "APPROVE",
      decisionNote: "Approved 60m OT",
    });

    // Repeated recalculations remain 100% consistent
    const r1 = await recalculateSessionRecord(prisma, mgrAActor, sessionId);
    const r2 = await recalculateSessionRecord(prisma, mgrAActor, sessionId);
    expect(r1.record.payableRegularMinutes).toBe(480);
    expect(r1.record.payableOvertimeMinutes).toBe(60);
    expect(r2.record.payableRegularMinutes).toBe(480);
    expect(r2.record.payableOvertimeMinutes).toBe(60);

    const payable = await getPayableTimeInputs(prisma, ownerActor);
    expect(payable.totalRegularMinutes).toBe(480);
    expect(payable.totalApprovedOvertimeMinutes).toBe(60);
  });
});
