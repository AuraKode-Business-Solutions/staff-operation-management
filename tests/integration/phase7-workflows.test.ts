import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPayableTimeInputs } from "@/modules/attendance/hours-service";
import { submitEmployeePunch } from "@/modules/attendance/service";
import type { ActorScope } from "@/modules/auth/permissions";
import { createEmployee } from "@/modules/directory/service";
import {
  createLeaveRequest,
  createLeaveType,
  getLeaveRequestDetailForActor,
  grantOrAdjustLeaveBalance,
  listLeaveBalancesForActor,
  listLeaveRequestsForActor,
  requestCancelLeave,
  reviewLeaveRequest,
  runMonthlyAccrual,
  withdrawLeaveRequest,
} from "@/modules/leave/service";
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
import { withTenantContext } from "@/server/tenant";
import { createConfiguredWorkplace } from "@/modules/workplaces/service";

const prisma = new PrismaClient();

describe("Phase 7 integration: leave ledger, idempotent accrual, concurrency, exact-once reversal, partial shift, isolation, capability", () => {
  const orgIds: string[] = [];
  const userIds: string[] = [];

  let orgId: string;
  let ownerActor: ActorScope;
  let mgrAActor: ActorScope;
  let empAActor: ActorScope;
  let empBActor: ActorScope;
  let branchAId: string;
  let branchBId: string;
  let empAId: string;
  let empBId: string;
  let casualTypeId: string;

  beforeAll(async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const makeUser = async (tag: string) => {
      const u = await prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p7-${tag}-${suffix}@test.invalid`,
          displayName: `P7 ${tag}`,
          emailVerified: true,
          isSynthetic: true,
        },
      });
      userIds.push(u.id);
      return u;
    };

    const ownerUser = await makeUser("owner");
    const mgrAUser = await makeUser("mgra");
    const empAUser = await makeUser("empa");
    const empBUser = await makeUser("empb");

    const ownerSess = await prisma.authSession.create({
      data: {
        id: randomUUID(),
        userId: ownerUser.id,
        token: `tok-p7-${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: `P7 Leave Org ${suffix}`,
        slug: `p7-leave-${suffix}`,
        industryTemplate: "OFFICE",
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
        { key: "breaks", enabled: true },
        { key: "leave", enabled: true },
        { key: "employee_portal", enabled: true },
      ],
    });

    const branchA = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-A",
      name: "Branch A",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.9716,
      longitude: 77.5946,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    const branchB = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-B",
      name: "Branch B",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 13.0,
      longitude: 77.6,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    });
    branchAId = branchA.id;
    branchBId = branchB.id;

    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.organizationMembership.createMany({
        data: [
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: mgrAUser.id,
            role: "MANAGER",
            workplaceId: branchAId,
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: empAUser.id,
            role: "EMPLOYEE",
            workplaceId: branchAId,
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: empBUser.id,
            role: "EMPLOYEE",
            workplaceId: branchBId,
            status: "ACTIVE",
          },
        ],
      });
    });

    mgrAActor = {
      userId: mgrAUser.id,
      organizationId: orgId,
      role: "MANAGER",
      workplaceId: branchAId,
    };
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
      workplaceId: branchBId,
    };

    const empA = await createEmployee(prisma, ownerActor, {
      employeeCode: "P7-A",
      fullName: "Emp A",
      email: `p7-ea-${suffix}@test.invalid`,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchAId,
      joinDate: "2026-01-01",
    });
    const empB = await createEmployee(prisma, ownerActor, {
      employeeCode: "P7-B",
      fullName: "Emp B",
      email: `p7-eb-${suffix}@test.invalid`,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchBId,
      joinDate: "2026-01-01",
    });
    empAId = empA.id;
    empBId = empB.id;

    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.employee.update({
        where: { id: empAId },
        data: { userId: empAUser.id },
      });
      await tx.employee.update({
        where: { id: empBId },
        data: { userId: empBUser.id },
      });
    });

    const cl = await createLeaveType(prisma, ownerActor, {
      code: "CL",
      name: "Casual Leave",
      isPaid: true,
      allowHalfDay: true,
      annualGrantDays: 12,
      monthlyAccrualDays: 1,
      maxCarryoverDays: 5,
      requiresApproval: true,
      color: "teal",
    });
    casualTypeId = cl.id;
  });

  afterAll(async () => {
    for (const id of orgIds) {
      await withTenantContext(prisma, id, async (tx) => {
        await tx.organization.deleteMany({ where: { id } });
      });
    }
    if (userIds.length > 0) {
      await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it("runs monthly accrual idempotently without double-crediting", async () => {
    const first = await runMonthlyAccrual(prisma, ownerActor, {
      periodMonth: "2026-12",
    });
    expect(first.createdCount).toBe(2); // empA + empB
    expect(first.skippedCount).toBe(0);

    const second = await runMonthlyAccrual(prisma, ownerActor, {
      periodMonth: "2026-12",
    });
    expect(second.createdCount).toBe(0);
    expect(second.skippedCount).toBe(2);

    const balA = await listLeaveBalancesForActor(prisma, empAActor, {
      scope: "self",
    });
    const clRow = balA.balances.find((b) => b.leaveTypeId === casualTypeId);
    expect(clRow?.availableHundredths).toBe(100); // exactly 1.0 day
  });

  it("serializes two concurrent approvals so the same 1.0 day balance cannot be double-spent", async () => {
    // empA currently has 1.0 day (100 hundredths) available.
    // Submit two separate non-overlapping 1.0 day pending requests (both pass preview against available=100).
    const r1 = await createLeaveRequest(prisma, empAActor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-01-10",
      endDate: "2027-01-10",
      halfDaySession: "FULL_DAY",
      reason: "Concurrent request 1",
    });
    const r2 = await createLeaveRequest(prisma, empAActor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-01-11",
      endDate: "2027-01-11",
      halfDaySession: "FULL_DAY",
      reason: "Concurrent request 2",
    });

    const results = await Promise.allSettled([
      reviewLeaveRequest(prisma, mgrAActor, r1.request.id, {
        decision: "APPROVE",
        note: "Race 1",
      }),
      reviewLeaveRequest(prisma, mgrAActor, r2.request.id, {
        decision: "APPROVE",
        note: "Race 2",
      }),
    ]);

    const succeeded = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    const balAfter = await listLeaveBalancesForActor(prisma, empAActor, {
      scope: "self",
    });
    const clRow = balAfter.balances.find((b) => b.leaveTypeId === casualTypeId);
    expect(clRow?.availableHundredths).toBe(0);
    expect(clRow?.usedHundredths).toBe(100);

    // Cancel the approved request and verify exact-once reversal restores balance to 1.0 day
    const approvedId =
      r1.request.id ===
      (succeeded[0] as PromiseFulfilledResult<{ id: string }>).value.id
        ? r1.request.id
        : r2.request.id;
    const losingId = approvedId === r1.request.id ? r2.request.id : r1.request.id;

    await withdrawLeaveRequest(prisma, empAActor, losingId);
    await requestCancelLeave(
      prisma,
      mgrAActor,
      approvedId,
      "Plans changed, restoring day",
    );

    // Attempting a second cancel must reject with CONFLICT and NOT double-reverse!
    await expect(
      reviewLeaveRequest(prisma, mgrAActor, approvedId, {
        decision: "APPROVE_CANCEL",
        note: "Duplicate cancel attempt",
      }),
    ).rejects.toThrow(/cancelled/i);

    const balRestored = await listLeaveBalancesForActor(prisma, empAActor, {
      scope: "self",
    });
    const clRestored = balRestored.balances.find(
      (b) => b.leaveTypeId === casualTypeId,
    );
    expect(clRestored?.availableHundredths).toBe(100);
    expect(clRestored?.usedHundredths).toBe(0);
  });

  it("enforces branch scope: Branch A manager cannot view or review Branch B requests", async () => {
    const reqB = await createLeaveRequest(prisma, empBActor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-01-15",
      endDate: "2027-01-15",
      halfDaySession: "FULL_DAY",
      reason: "Branch B employee day off",
    });

    const teamForMgrA = await listLeaveRequestsForActor(prisma, mgrAActor, {
      scope: "team",
    });
    expect(teamForMgrA.some((r) => r.id === reqB.request.id)).toBe(false);

    await expect(
      getLeaveRequestDetailForActor(prisma, mgrAActor, reqB.request.id),
    ).rejects.toThrow(/permission/i);

    await expect(
      reviewLeaveRequest(prisma, mgrAActor, reqB.request.id, {
        decision: "APPROVE",
        note: "Cross-branch attempt",
      }),
    ).rejects.toThrow(/assigned branch/i);

    // Employee A also cannot read Employee B's request directly
    await expect(
      getLeaveRequestDetailForActor(prisma, empAActor, reqB.request.id),
    ).rejects.toThrow(/permission/i);
  });

  it("reconciles half-day approved leave with worked attendance without inflating payable worked or overtime minutes", async () => {
    await grantOrAdjustLeaveBalance(prisma, ownerActor, {
      employeeId: empAId,
      leaveTypeId: casualTypeId,
      entryType: "GRANT",
      days: 2,
      note: "Extra grant for partial shift test",
    });

    const tpl = await createShiftTemplate(prisma, ownerActor, {
      code: "DAY",
      name: "Day Shift",
      shiftType: "FIXED",
      startTime: "09:00",
      endTime: "17:00",
      minimumHeadcount: 1,
      breakMinutes: 60,
      color: "teal",
    });
    const roster = await createRoster(prisma, ownerActor, {
      workplaceId: branchAId,
      name: "P7 Partial Shift Roster",
      startDate: "2026-12-20",
      endDate: "2026-12-20",
    });
    await upsertShiftAssignment(prisma, ownerActor, roster.id, {
      employeeId: empAId,
      workDate: "2026-12-20",
      kind: "SHIFT",
      shiftTemplateId: tpl.id,
      replaceExistingForDay: true,
    });
    await publishRoster(prisma, ownerActor, roster.id, {
      acknowledgeWarnings: true,
    });

    // Emp A works morning half 09:00–13:00 (240m)
    await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: `p7-in-${randomUUID()}`,
        direction: "CLOCK_IN",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2026-12-20", "09:00", "Asia/Kolkata"),
    );
    await submitEmployeePunch(
      prisma,
      empAActor,
      {
        clientEventId: `p7-out-${randomUUID()}`,
        direction: "CLOCK_OUT",
        method: "GEOFENCE",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isSimulatedLocation: true,
      },
      undefined,
      localDateTimeToUtc("2026-12-20", "13:00", "Asia/Kolkata"),
    );

    // Submit & approve SECOND_HALF leave for 2026-12-20 — triggers recalculation!
    const halfReq = await createLeaveRequest(prisma, empAActor, {
      leaveTypeId: casualTypeId,
      startDate: "2026-12-20",
      endDate: "2026-12-20",
      halfDaySession: "SECOND_HALF",
      reason: "Half-day afternoon appointment",
    });
    await reviewLeaveRequest(prisma, mgrAActor, halfReq.request.id, {
      decision: "APPROVE",
      note: "Covered afternoon",
    });

    const payable = await getPayableTimeInputs(prisma, ownerActor, {
      fromDate: "2026-12-20",
      toDate: "2026-12-20",
    });
    expect(payable.finalizedCount).toBe(1);
    const rec = payable.records[0]!;
    expect(rec.isEarlyDeparture).toBe(false);
    expect(rec.isMinimumHoursShort).toBe(false);
    expect(rec.payableRegularMinutes).toBe(240);
    expect(rec.payableOvertimeMinutes).toBe(0);
    expect(rec.approvedLeave?.halfDaySession).toBe("SECOND_HALF");
    expect(rec.approvedLeave?.isPaid).toBe(true);
    expect(payable.paidLeaveHundredths).toBe(50);
    expect(payable.unpaidLeaveHundredths).toBe(0);
  });

  it("blocks leave mutations with CAPABILITY_DISABLED while preserving historical reads", async () => {
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "leave", enabled: false }],
    });

    await expect(
      createLeaveRequest(prisma, empAActor, {
        leaveTypeId: casualTypeId,
        startDate: "2027-02-01",
        endDate: "2027-02-01",
        halfDaySession: "FULL_DAY",
        reason: "Should be blocked",
      }),
    ).rejects.toThrow(/disabled/i);

    // Reads still succeed
    const reads = await listLeaveRequestsForActor(prisma, empAActor, {
      scope: "self",
    });
    expect(reads.length).toBeGreaterThan(0);

    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "leave", enabled: true }],
    });
  });

  it("computes real half-day time-window branch coverage with short-staffed warning vs exact boundary", async () => {
    // Create 2 extra Branch A employees (total 3 on Day Shift 09:00–17:00, min headcount 2)
    // plus 1 Night Shift employee (22:00–06:00) who must NOT count during 13:00–17:00.
    const makeEmp = async (code: string, name: string) => {
      const u = await prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `cov-${code}-${Date.now()}-${Math.floor(Math.random() * 1000)}@test.invalid`,
          displayName: name,
          emailVerified: true,
          isSynthetic: true,
        },
      });
      userIds.push(u.id);
      const e = await createEmployee(prisma, ownerActor, {
        employeeCode: code,
        fullName: name,
        email: u.email,
        employmentType: "FULL_TIME",
        primaryWorkplaceId: branchAId,
        joinDate: "2026-01-01",
      });
      await withTenantContext(prisma, orgId, async (tx) => {
        await tx.employee.update({ where: { id: e.id }, data: { userId: u.id } });
        await tx.organizationMembership.create({
          data: {
            id: randomUUID(),
            organizationId: orgId,
            userId: u.id,
            role: "EMPLOYEE",
            workplaceId: branchAId,
            status: "ACTIVE",
          },
        });
      });
      await grantOrAdjustLeaveBalance(prisma, ownerActor, {
        employeeId: e.id,
        leaveTypeId: casualTypeId,
        entryType: "OPENING",
        days: 5,
        note: "Coverage test balance",
      });
      return {
        emp: e,
        actor: {
          userId: u.id,
          organizationId: orgId,
          role: "EMPLOYEE" as const,
          workplaceId: branchAId,
        },
      };
    };

    const empC = await makeEmp("COV-C", "Teammate C");
    const empD = await makeEmp("COV-D", "Teammate D");
    const empNight = await makeEmp("COV-N", "Night Staff");

    const dayMin2 = await createShiftTemplate(prisma, ownerActor, {
      code: "DAY2",
      name: "Morning Min 2",
      shiftType: "FIXED",
      startTime: "09:00",
      endTime: "17:00",
      minimumHeadcount: 2,
      breakMinutes: 60,
      color: "teal",
    });
    const nightTpl = await createShiftTemplate(prisma, ownerActor, {
      code: "NITE",
      name: "Night",
      shiftType: "OVERNIGHT",
      startTime: "22:00",
      endTime: "06:00",
      minimumHeadcount: 1,
      breakMinutes: 30,
      color: "violet",
    });

    const roster = await createRoster(prisma, ownerActor, {
      workplaceId: branchAId,
      name: "Coverage Boundary Roster",
      startDate: "2027-03-01",
      endDate: "2027-03-02",
    });
    for (const d of ["2027-03-01", "2027-03-02"]) {
      for (const id of [empAId, empC.emp.id, empD.emp.id]) {
        await upsertShiftAssignment(prisma, ownerActor, roster.id, {
          employeeId: id,
          workDate: d,
          kind: "SHIFT",
          shiftTemplateId: dayMin2.id,
          replaceExistingForDay: true,
        });
      }
      await upsertShiftAssignment(prisma, ownerActor, roster.id, {
        employeeId: empNight.emp.id,
        workDate: d,
        kind: "SHIFT",
        shiftTemplateId: nightTpl.id,
        replaceExistingForDay: true,
      });
    }
    await publishRoster(prisma, ownerActor, roster.id, {
      acknowledgeWarnings: true,
    });

    // Day 1 (2027-03-01): Teammate C has approved SECOND_HALF leave (13:00–17:00).
    // Emp A requests SECOND_HALF (13:00–17:00) -> only Teammate D remains (1 < 2 min) -> WARNING!
    const cLeave1 = await createLeaveRequest(prisma, empC.actor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-03-01",
      endDate: "2027-03-01",
      halfDaySession: "SECOND_HALF",
      reason: "Afternoon leave Day 1",
    });
    await reviewLeaveRequest(prisma, mgrAActor, cLeave1.request.id, {
      decision: "APPROVE",
      note: "OK",
    });
    const aReqShort = await createLeaveRequest(prisma, empAActor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-03-01",
      endDate: "2027-03-01",
      halfDaySession: "SECOND_HALF",
      reason: "Short-staffed check",
    });

    // Day 2 (2027-03-02): Teammate C has approved FIRST_HALF leave (09:00–13:00).
    // Emp A requests SECOND_HALF (13:00–17:00) -> Teammate C + D both work afternoon (2 === 2 min) -> NO WARNING!
    const cLeave2 = await createLeaveRequest(prisma, empC.actor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-03-02",
      endDate: "2027-03-02",
      halfDaySession: "FIRST_HALF",
      reason: "Morning leave Day 2",
    });
    await reviewLeaveRequest(prisma, mgrAActor, cLeave2.request.id, {
      decision: "APPROVE",
      note: "OK",
    });
    const aReqExact = await createLeaveRequest(prisma, empAActor, {
      leaveTypeId: casualTypeId,
      startDate: "2027-03-02",
      endDate: "2027-03-02",
      halfDaySession: "SECOND_HALF",
      reason: "Exact boundary check",
    });

    const team = await listLeaveRequestsForActor(prisma, mgrAActor, {
      scope: "team",
      status: "PENDING",
    });

    const shortCard = team.find((r) => r.id === aReqShort.request.id)!;
    expect(shortCard.coverage[0]?.requestedWindowLabel).toBe("13:00–17:00");
    expect(shortCard.coverage[0]?.availableWorkingNames).toEqual(["Teammate D"]);
    expect(shortCard.coverage[0]?.onLeaveNames).toEqual(["Teammate C"]);
    expect(shortCard.coverage[0]?.minimumRequired).toBe(2);
    expect(shortCard.coverage[0]?.isShortStaffed).toBe(true);
    expect(shortCard.coverage[0]?.warningMessage).toContain("13:00–17:00");

    const exactCard = team.find((r) => r.id === aReqExact.request.id)!;
    expect(exactCard.coverage[0]?.requestedWindowLabel).toBe("13:00–17:00");
    expect(exactCard.coverage[0]?.availableWorkingNames).toHaveLength(2);
    expect(exactCard.coverage[0]?.minimumRequired).toBe(2);
    expect(exactCard.coverage[0]?.isShortStaffed).toBe(false);
    expect(exactCard.coverage[0]?.warningMessage).toBeNull();
  });
});
