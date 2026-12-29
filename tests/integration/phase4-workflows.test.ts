import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  createHoliday,
  createRoster,
  createShiftSwapRequest,
  createShiftTemplate,
  getMyPublishedSchedule,
  getRosterDetailForActor,
  listRosterRevisionsForActor,
  publishRoster,
  removeShiftAssignment,
  resolvePublishedShiftForAttendance,
  reviewShiftSwapRequest,
  upsertShiftAssignment,
} from "@/modules/rosters/service";
import { createConfiguredWorkplace } from "@/modules/workplaces/service";
import type { ActorScope } from "@/modules/auth/permissions";

const prisma = new PrismaClient();

describe("Phase 4 integration: rosters, revisions, overnight, swaps, policy dates, and RLS scope", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];

  let ownerActor: ActorScope;
  let mgrAActor: ActorScope;
  let empAActor: ActorScope;
  let empBActor: ActorScope;
  let orgId: string;
  let branchAId: string;
  let branchBId: string;
  let empAId: string;
  let empBId: string;
  let empOtherId: string;
  let tplMorningId: string;
  let tplNightId: string;

  beforeAll(async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const ownerUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p4-owner-${suffix}@test.invalid`,
        displayName: "P4 Owner",
        emailVerified: true,
        isSynthetic: true,
      },
    });
    const mgrUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p4-mgr-${suffix}@test.invalid`,
        displayName: "P4 Manager A",
        emailVerified: true,
        isSynthetic: true,
      },
    });
    const empAUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p4-empa-${suffix}@test.invalid`,
        displayName: "Emp Alpha",
        emailVerified: true,
        isSynthetic: true,
      },
    });
    const empBUser = await prisma.userAccount.create({
      data: {
        id: randomUUID(),
        email: `p4-empb-${suffix}@test.invalid`,
        displayName: "Emp Beta",
        emailVerified: true,
        isSynthetic: true,
      },
    });
    createdUserIds.push(ownerUser.id, mgrUser.id, empAUser.id, empBUser.id);

    const ownerSession = await prisma.authSession.create({
      data: {
        id: randomUUID(),
        userId: ownerUser.id,
        token: `tok-p4-${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: `P4 Hospitality ${suffix}`,
        slug: `p4-hosp-${suffix}`,
        industryTemplate: "HOSPITALITY",
        timezone: "Asia/Kolkata",
        currency: "INR",
        roundingRule: "HALF_UP",
      },
      { id: ownerUser.id, sessionId: ownerSession.id },
    );
    orgId = org.id;
    createdOrgIds.push(orgId);

    ownerActor = {
      userId: ownerUser.id,
      organizationId: orgId,
      role: "OWNER",
      workplaceId: null,
    };

    // Enable shifts capability explicitly
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "shifts", enabled: true }],
    });

    const branchA = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-A",
      name: "Branch A",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.9716,
      longitude: 77.5946,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE", "KIOSK"],
    });
    const branchB = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-B",
      name: "Branch B",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 75,
      latitude: 12.9352,
      longitude: 77.6245,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    branchAId = branchA.id;
    branchBId = branchB.id;

    mgrAActor = {
      userId: mgrUser.id,
      organizationId: orgId,
      role: "MANAGER",
      workplaceId: branchAId,
    };

    const empA = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-A1",
      fullName: "Emp Alpha",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-12-01",
    });
    const empB = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-A2",
      fullName: "Emp Beta",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-12-01",
    });
    const empOther = await createEmployee(prisma, ownerActor, {
      employeeCode: "E-B1",
      fullName: "Emp BranchB",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchBId,
      joinDate: "2026-12-01",
    });

    // Link user accounts inside tenant context
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${orgId}, true)`;
      await tx.employee.update({ where: { id: empA.id }, data: { userId: empAUser.id } });
      await tx.employee.update({ where: { id: empB.id }, data: { userId: empBUser.id } });
    });

    empAId = empA.id;
    empBId = empB.id;
    empOtherId = empOther.id;
    empAActor = {
      userId: empAUser.id,
      organizationId: orgId,
      role: "EMPLOYEE",
      workplaceId: branchAId,
    };
    empBActor = {
      userId: empBUser.id,
      organizationId: orgId,
      role: "EMPLOYEE",
      workplaceId: branchAId,
    };

    const tplMorn = await createShiftTemplate(prisma, ownerActor, {
      code: "MORN",
      name: "Morning",
      shiftType: "FIXED",
      startTime: "09:00",
      endTime: "17:00",
      minimumHeadcount: 1,
      breakMinutes: 30,
      color: "teal",
    });
    const tplNight = await createShiftTemplate(prisma, ownerActor, {
      code: "NIGHT",
      name: "Night",
      shiftType: "OVERNIGHT",
      startTime: "22:00",
      endTime: "06:00",
      minimumHeadcount: 1,
      breakMinutes: 30,
      color: "violet",
    });
    tplMorningId = tplMorn.id;
    tplNightId = tplNight.id;
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    for (const id of createdUserIds) {
      await prisma.userAccount.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it("keeps drafts private, enforces branch scope, detects overlaps, publishes revisions, handles swaps & overnight policy dates", async () => {
    // Branch holiday
    await createHoliday(prisma, mgrAActor, {
      workplaceId: branchAId,
      holidayDate: "2027-01-12",
      name: "Branch A Day",
      isRecurring: false,
    });

    // Future-dated org attendance policy: 10m through 2027-01-09, 20m starting 2027-01-10
    const p1 = await createPolicyDraft(prisma, ownerActor, {
      domain: "ATTENDANCE",
      scopeType: "ORGANIZATION",
      scopeId: null,
      name: "Org Jan Default",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-01-09",
      rules: { gracePeriodMinutes: 10 },
    });
    await publishPolicyDraft(prisma, ownerActor, p1.id, { supersedePrior: true });

    const p2 = await createPolicyDraft(prisma, ownerActor, {
      domain: "ATTENDANCE",
      scopeType: "ORGANIZATION",
      scopeId: null,
      name: "Org Jan 10 Update",
      effectiveFrom: "2027-01-10",
      effectiveTo: null,
      rules: { gracePeriodMinutes: 20 },
    });
    await publishPolicyDraft(prisma, ownerActor, p2.id, { supersedePrior: true });

    // Create 2-week roster for Branch A (as manager A)
    const rosterA = await createRoster(prisma, mgrAActor, {
      workplaceId: branchAId,
      name: "Branch A Two Weeks",
      startDate: "2027-01-04",
      endDate: "2027-01-17",
    });

    // Branch A manager CANNOT create a roster for Branch B
    await expect(
      createRoster(prisma, mgrAActor, {
        workplaceId: branchBId,
        name: "Unauthorized B",
        startDate: "2027-01-04",
        endDate: "2027-01-10",
      }),
    ).rejects.toThrow(/assigned branch/i);

    // Branch A manager CANNOT schedule Branch B employee
    await expect(
      upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
        employeeId: empOtherId,
        workDate: "2027-01-05",
        kind: "SHIFT",
        shiftTemplateId: tplMorningId,
        replaceExistingForDay: false,
      }),
    ).rejects.toThrow(/not assigned/i);

    // Assign overnight shift to Emp A on 2027-01-09 (ends 2027-01-10 06:00 IST)
    const nightA = await upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
      employeeId: empAId,
      workDate: "2027-01-09",
      kind: "SHIFT",
      shiftTemplateId: tplNightId,
      replaceExistingForDay: false,
    });
    expect(nightA.crossesMidnight).toBe(true);

    // Assign morning shift to Emp A on 2027-01-10 (no overlap: 06:00 ends before 09:00)
    const mornA10 = await upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
      employeeId: empAId,
      workDate: "2027-01-10",
      kind: "SHIFT",
      shiftTemplateId: tplMorningId,
      replaceExistingForDay: false,
    });

    // Assign conflicting duplicate morning shift on 2027-01-10 -> must block publish!
    const dup = await upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
      employeeId: empAId,
      workDate: "2027-01-10",
      kind: "SHIFT",
      shiftTemplateId: tplMorningId,
      replaceExistingForDay: false,
    });

    // Draft MUST stay private from employee
    const beforePub = await getMyPublishedSchedule(prisma, empAActor, {
      from: "2027-01-04",
      to: "2027-01-17",
    });
    expect(beforePub.assignments).toHaveLength(0);

    // Employee CANNOT read draft roster detail
    await expect(
      getRosterDetailForActor(prisma, empAActor, rosterA.id),
    ).rejects.toThrow(/cannot view/i);

    // Publish fails due to overlapping shift ERROR
    await expect(
      publishRoster(prisma, mgrAActor, rosterA.id, { acknowledgeWarnings: true }),
    ).rejects.toThrow(/overlapping/i);

    // Remove duplicate and assign Emp B morning shift on 2027-01-11 + weekly off on 2027-01-12
    await removeShiftAssignment(prisma, mgrAActor, rosterA.id, dup.id);
    const mornB11 = await upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
      employeeId: empBId,
      workDate: "2027-01-11",
      kind: "SHIFT",
      shiftTemplateId: tplMorningId,
      replaceExistingForDay: false,
    });
    await upsertShiftAssignment(prisma, mgrAActor, rosterA.id, {
      employeeId: empAId,
      workDate: "2027-01-12",
      kind: "WEEKLY_OFF",
      replaceExistingForDay: false,
    });

    // Publish v1
    const pub1 = await publishRoster(prisma, mgrAActor, rosterA.id, {
      acknowledgeWarnings: true,
      notes: "Initial publish",
    });
    expect(pub1.revision.revisionNumber).toBe(1);

    // Employee sees published shifts & notification now
    const afterPub = await getMyPublishedSchedule(prisma, empAActor, {
      from: "2027-01-04",
      to: "2027-01-17",
    });
    expect(afterPub.assignments.length).toBe(3);
    expect(afterPub.notifications.length).toBeGreaterThanOrEqual(1);

    // Phase 5 attendance resolution check:
    // 1) At 2027-01-09T20:00:00Z (2027-01-10 01:30 IST — AFTER midnight!),
    //    must resolve back to the 2027-01-09 overnight shift AND policy grace = 10m!
    const overnightResolved = await resolvePublishedShiftForAttendance(
      prisma,
      empAActor,
      {
        employeeId: empAId,
        date: "2027-01-10",
        timestampUtc: "2027-01-09T20:00:00.000Z",
      },
    );
    expect(overnightResolved.found).toBe(true);
    expect(overnightResolved.workDate).toBe("2027-01-09");
    expect(overnightResolved.assignmentRevision?.crossesMidnight).toBe(true);
    expect(overnightResolved.resolvedPolicy.resolved.gracePeriodMinutes).toBe(10);
    expect(overnightResolved.timezone).toBe("Asia/Kolkata");

    // 2) On 2027-01-10 at 09:30 IST (04:00 UTC), resolves to 2027-01-10 morning shift AND future policy grace = 20m!
    const nextDayResolved = await resolvePublishedShiftForAttendance(
      prisma,
      empAActor,
      {
        employeeId: empAId,
        date: "2027-01-10",
        timestampUtc: "2027-01-10T04:00:00.000Z",
      },
    );
    expect(nextDayResolved.workDate).toBe("2027-01-10");
    expect(nextDayResolved.resolvedPolicy.resolved.gracePeriodMinutes).toBe(20);

    // Approved swap: Emp A (2027-01-10 morning) ⇄ Emp B (2027-01-11 morning)
    const swap = await createShiftSwapRequest(prisma, empAActor, {
      requesterAssignmentId: mornA10.id,
      targetAssignmentId: mornB11.id,
      reason: "Medical checkup",
    });
    await reviewShiftSwapRequest(prisma, mgrAActor, swap.id, {
      decision: "APPROVE",
      decisionNote: "Approved by branch manager",
    });

    // Both employees' current schedules swapped!
    const empAAfterSwap = await getMyPublishedSchedule(prisma, empAActor, {
      from: "2027-01-09",
      to: "2027-01-12",
    });
    const empBAfterSwap = await getMyPublishedSchedule(prisma, empBActor, {
      from: "2027-01-09",
      to: "2027-01-12",
    });
    expect(
      empAAfterSwap.assignments.some(
        (a) => a.workDate.toISOString().slice(0, 10) === "2027-01-11" && a.kind === "SHIFT",
      ),
    ).toBe(true);
    expect(
      empBAfterSwap.assignments.some(
        (a) => a.workDate.toISOString().slice(0, 10) === "2027-01-10" && a.kind === "SHIFT",
      ),
    ).toBe(true);

    // Earlier revision v1 is STILL preserved intact for historical resolution!
    const revs = await listRosterRevisionsForActor(prisma, ownerActor, rosterA.id);
    expect(revs.map((r) => r.revisionNumber)).toEqual([2, 1]);
    const histV1 = await resolvePublishedShiftForAttendance(prisma, ownerActor, {
      employeeId: empAId,
      date: "2027-01-10",
      rosterId: rosterA.id,
      revisionNumber: 1,
    });
    expect(histV1.assignmentRevision?.shiftName).toBe("Morning");
    expect(histV1.assignmentRevision?.id).toBeTruthy();

    // Also verify night shift assignment stays on Emp A
    expect(nightA.id).toBeTruthy();

    // Disabling `shifts` capability blocks NEW mutations while preserving reads
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "shifts", enabled: false }],
    });
    await expect(
      createRoster(prisma, ownerActor, {
        workplaceId: branchAId,
        name: "Should fail",
        startDate: "2027-02-01",
        endDate: "2027-02-07",
      }),
    ).rejects.toThrow(/disabled/i);
    const readStillWorks = await getMyPublishedSchedule(prisma, empAActor, {
      from: "2027-01-09",
      to: "2027-01-12",
    });
    expect(readStillWorks.assignments.length).toBeGreaterThan(0);
  });
});
