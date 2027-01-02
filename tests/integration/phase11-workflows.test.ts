import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  assignVisits,
  cancelVisit,
  createFieldSite,
  createFieldTerritory,
  getVisitDetailForActor,
  listFieldAdminData,
  listMyVisitsForActor,
  reassignVisit,
  recordVisitEvent,
  reviewFieldVisit,
} from "../../src/modules/field/service";
import { withTenantContext } from "../../src/server/tenant";

const prisma = new PrismaClient();

describe("Phase 11 integration: field territories, customer sites, recurring visits, GPS/QR, attendance link, offline conflicts, and branch/org isolation", () => {
  const createdOrgIds: string[] = [];

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      await withTenantContext(prisma, orgId, async (tx) => {
        await tx.fieldVisitEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.fieldVisit.deleteMany({ where: { organizationId: orgId } });
        await tx.fieldSite.deleteMany({ where: { organizationId: orgId } });
        await tx.fieldTerritory.deleteMany({ where: { organizationId: orgId } });
        await tx.attendancePunchEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.attendanceSession.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  async function setupOrg(tag: string, fieldEnabled = true) {
    const mkUser = (label: string) =>
      prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p11-${label}-${tag}-${Math.floor(Math.random() * 10000)}@test.invalid`,
          displayName: `P11 ${label}`,
          status: "ACTIVE",
          isSynthetic: true,
        },
      });
    const [ownerU, mgrAU, mgrBU, rep1U, rep2U] = await Promise.all([
      mkUser("owner"),
      mkUser("mgra"),
      mkUser("mgrb"),
      mkUser("rep1"),
      mkUser("rep2"),
    ]);

    const orgId = randomUUID();
    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.organization.create({
        data: {
          id: orgId,
          name: `P11 Org ${tag}`,
          slug: `p11-${tag}-${Math.floor(Math.random() * 10000)}`,
          industryTemplate: "WAREHOUSE_DISTRIBUTION",
          timezone: "Asia/Kolkata",
          currency: "INR",
          roundingRule: "HALF_UP",
          isSynthetic: true,
        },
      });
      await tx.organizationCapability.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          capabilityKey: "field_sales",
          enabled: fieldEnabled,
        },
      });

      const wpA = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          code: "BR-A",
          name: "Branch A",
          type: "OFFICE",
          timezone: "Asia/Kolkata",
        },
      });
      const wpB = await tx.workplace.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          code: "BR-B",
          name: "Branch B",
          type: "WAREHOUSE",
          timezone: "Asia/Kolkata",
        },
      });

      await tx.organizationMembership.createMany({
        data: [
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: ownerU.id,
            role: "OWNER",
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: mgrAU.id,
            role: "MANAGER",
            workplaceId: wpA.id,
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: mgrBU.id,
            role: "MANAGER",
            workplaceId: wpB.id,
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: rep1U.id,
            role: "FIELD_REP",
            workplaceId: wpA.id,
            status: "ACTIVE",
          },
          {
            id: randomUUID(),
            organizationId: orgId,
            userId: rep2U.id,
            role: "FIELD_REP",
            workplaceId: wpA.id,
            status: "ACTIVE",
          },
        ],
      });

      const emp1 = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "FR-001",
          fullName: "Devika Rep",
          email: rep1U.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wpA.id,
          userId: rep1U.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const emp2 = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          employeeCode: "FR-002",
          fullName: "Vikram Rep",
          email: rep2U.email,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wpA.id,
          userId: rep2U.id,
          joinDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      });

      createdOrgIds.push(orgId);
      return { wpA, wpB, emp1, emp2 };
    });

    const ids = await withTenantContext(prisma, orgId, async (tx) => {
      const [wpA, wpB, emp1, emp2] = await Promise.all([
        tx.workplace.findFirstOrThrow({ where: { organizationId: orgId, code: "BR-A" } }),
        tx.workplace.findFirstOrThrow({ where: { organizationId: orgId, code: "BR-B" } }),
        tx.employee.findFirstOrThrow({ where: { organizationId: orgId, employeeCode: "FR-001" } }),
        tx.employee.findFirstOrThrow({ where: { organizationId: orgId, employeeCode: "FR-002" } }),
      ]);
      return { wpA, wpB, emp1, emp2 };
    });

    return {
      orgId,
      ...ids,
      owner: { userId: ownerU.id, organizationId: orgId, role: "OWNER" as const, workplaceId: null },
      mgrA: { userId: mgrAU.id, organizationId: orgId, role: "MANAGER" as const, workplaceId: ids.wpA.id },
      mgrB: { userId: mgrBU.id, organizationId: orgId, role: "MANAGER" as const, workplaceId: ids.wpB.id },
      rep1: { userId: rep1U.id, organizationId: orgId, role: "FIELD_REP" as const, workplaceId: ids.wpA.id },
      rep2: { userId: rep2U.id, organizationId: orgId, role: "FIELD_REP" as const, workplaceId: ids.wpA.id },
    };
  }

  it("manages territories, customer sites, idempotent recurring visits, GPS/QR checks, and optional attendance linkage", async () => {
    const ctx = await setupOrg("main");

    // 1. Territory & customer sites (distinct from shift workplaces)
    const terrA = await createFieldTerritory(prisma, ctx.mgrA, {
      code: "CENT",
      name: "Central Zone",
      workplaceId: ctx.wpA.id,
    });
    const terrB = await createFieldTerritory(prisma, ctx.owner, {
      code: "WEST",
      name: "West Zone",
      workplaceId: ctx.wpB.id,
    });

    const siteSeparate = await createFieldSite(prisma, ctx.mgrA, {
      code: "CUST-1",
      name: "Indiranagar Cafe",
      customerName: "Cafe One",
      territoryId: terrA.id,
      latitude: 12.9784,
      longitude: 77.6408,
      geofenceRadiusMeters: 75,
      verificationMethod: "GPS_OR_QR",
      countsForAttendance: false,
    });
    expect(siteSeparate.siteQrToken).toMatch(/^QR-SITE-/);
    expect(siteSeparate.site.siteQrTokenHash).toBeUndefined();

    const siteLinked = await createFieldSite(prisma, ctx.mgrA, {
      code: "CUST-2",
      name: "Koramangala Bistro",
      customerName: "Bistro Two",
      territoryId: terrA.id,
      latitude: 12.9352,
      longitude: 77.6245,
      geofenceRadiusMeters: 75,
      verificationMethod: "GPS",
      countsForAttendance: true,
    });

    // Manager A cannot create sites in Branch B territory
    await expect(
      createFieldSite(prisma, ctx.mgrA, {
        code: "CUST-BAD",
        name: "Bad Site",
        customerName: "Forbidden",
        territoryId: terrB.id,
      }),
    ).rejects.toThrow(/assigned branch/i);

    // 2. Recurring assignment + retry deduplication (no duplicates!)
    const firstBatch = await assignVisits(prisma, ctx.mgrA, {
      siteId: siteSeparate.site.id,
      assignedEmployeeId: ctx.emp1.id,
      scheduledDate: "2027-01-05",
      windowStartLocal: "10:00",
      windowEndLocal: "11:00",
      recurrence: "WEEKLY",
      recurrenceCount: 3,
      idempotencyKey: "rec-batch-1",
    });
    expect(firstBatch.visits).toHaveLength(3);
    expect(firstBatch.duplicateCount).toBe(0);
    expect(firstBatch.visits.map((v) => v.scheduledDate)).toEqual([
      "2027-01-05",
      "2027-01-12",
      "2027-01-19",
    ]);

    const retryBatch = await assignVisits(prisma, ctx.mgrA, {
      siteId: siteSeparate.site.id,
      assignedEmployeeId: ctx.emp1.id,
      scheduledDate: "2027-01-05",
      recurrence: "WEEKLY",
      recurrenceCount: 3,
      idempotencyKey: "rec-batch-1",
    });
    expect(retryBatch.visits).toHaveLength(3);
    expect(retryBatch.duplicateCount).toBe(3);

    const v1 = firstBatch.visits[0]!;
    const v2 = firstBatch.visits[1]!;

    // 3. Site QR invalid rejected, valid accepted; separate site creates NO attendance punch
    const badQr = await recordVisitEvent(prisma, ctx.rep1, v1.id, {
      clientEventId: "evt-bad-qr",
      eventType: "CHECK_IN",
      method: "SITE_QR",
      siteQrCode: "QR-SITE-WRONG00",
    });
    expect(badQr.verificationStatus).toBe("REJECTED");

    const goodQr = await recordVisitEvent(prisma, ctx.rep1, v1.id, {
      clientEventId: "evt-good-qr",
      eventType: "CHECK_IN",
      method: "SITE_QR",
      siteQrCode: siteSeparate.siteQrToken!,
    });
    expect(goodQr.verificationStatus).toBe("ACCEPTED");
    expect(goodQr.attendancePunchEventId).toBeNull();

    // Outside GPS rejected; uncertain GPS sent to NEEDS_REVIEW
    const outsideGps = await recordVisitEvent(prisma, ctx.rep1, v2.id, {
      clientEventId: "evt-out-gps",
      eventType: "CHECK_IN",
      method: "GPS",
      locationStatus: "CAPTURED",
      latitude: 12.99,
      longitude: 77.66,
      accuracyMeters: 15,
    });
    expect(outsideGps.verificationStatus).toBe("REJECTED");

    const uncertainGps = await recordVisitEvent(prisma, ctx.rep1, v2.id, {
      clientEventId: "evt-unc-gps",
      eventType: "CHECK_IN",
      method: "GPS",
      locationStatus: "CAPTURED",
      latitude: 12.97905,
      longitude: 77.6408,
      accuracyMeters: 30,
    });
    expect(uncertainGps.verificationStatus).toBe("NEEDS_REVIEW");

    // Manager approves review
    const reviewed = await reviewFieldVisit(prisma, ctx.mgrA, v2.id, {
      decision: "APPROVE",
      note: "Verified photo via WhatsApp",
    });
    expect(reviewed.status).toBe("IN_PROGRESS");

    // 4. Optional attendance linkage creates EXACTLY 1 AttendancePunchEvent even on retry
    const linkedBatch = await assignVisits(prisma, ctx.mgrA, {
      siteId: siteLinked.site.id,
      assignedEmployeeId: ctx.emp1.id,
      scheduledDate: "2027-01-06",
      recurrence: "NONE",
      idempotencyKey: "linked-visit-1",
    });
    const lv = linkedBatch.visits[0]!;

    const linkIn1 = await recordVisitEvent(prisma, ctx.rep1, lv.id, {
      clientEventId: "evt-link-in-1",
      eventType: "CHECK_IN",
      method: "GPS",
      locationStatus: "CAPTURED",
      latitude: 12.9352,
      longitude: 77.6245,
      accuracyMeters: 12,
    });
    expect(linkIn1.verificationStatus).toBe("ACCEPTED");
    expect(linkIn1.attendancePunchEventId).toBeTruthy();

    const linkRetry = await recordVisitEvent(prisma, ctx.rep1, lv.id, {
      clientEventId: "evt-link-in-1",
      eventType: "CHECK_IN",
      method: "GPS",
      locationStatus: "CAPTURED",
      latitude: 12.9352,
      longitude: 77.6245,
      accuracyMeters: 12,
    });
    expect(linkRetry.duplicate).toBe(true);

    const punchCount = await withTenantContext(prisma, ctx.orgId, (tx) =>
      tx.attendancePunchEvent.count({
        where: {
          organizationId: ctx.orgId,
          employeeId: ctx.emp1.id,
          sourceChannel: "FIELD_VISIT",
        },
      }),
    );
    expect(punchCount).toBe(1);
  });

  it("detects offline reassignment & cancellation conflicts, audits actions, and enforces branch & org isolation", async () => {
    const org1 = await setupOrg("conflict1");
    const org2 = await setupOrg("conflict2");

    const terr1 = await createFieldTerritory(prisma, org1.mgrA, {
      code: "Z1",
      name: "Zone 1",
      workplaceId: org1.wpA.id,
    });
    const site1 = await createFieldSite(prisma, org1.mgrA, {
      code: "S1",
      name: "Customer A",
      customerName: "Cust A",
      territoryId: terr1.id,
      latitude: 12.9716,
      longitude: 77.5946,
      geofenceRadiusMeters: 75,
      verificationMethod: "GPS",
    });

    const b1 = await assignVisits(prisma, org1.mgrA, {
      siteId: site1.site.id,
      assignedEmployeeId: org1.emp1.id,
      scheduledDate: "2027-01-08",
      recurrence: "NONE",
      idempotencyKey: "off-reassign",
    });
    const vReassign = b1.visits[0]!;

    const b2 = await assignVisits(prisma, org1.mgrA, {
      siteId: site1.site.id,
      assignedEmployeeId: org1.emp1.id,
      scheduledDate: "2027-01-09",
      recurrence: "NONE",
      idempotencyKey: "off-cancel",
    });
    const vCancel = b2.visits[0]!;

    // Manager reassigns vReassign to rep2 and cancels vCancel (bumps assignmentVersion)
    const afterReassign = await reassignVisit(prisma, org1.mgrA, vReassign.id, {
      newEmployeeId: org1.emp2.id,
      reason: "Rep 1 covering Koramangala",
    });
    expect(afterReassign.assignmentVersion).toBe(2);

    const afterCancel = await cancelVisit(prisma, org1.mgrA, vCancel.id, {
      reason: "Customer closed for maintenance",
    });
    expect(afterCancel.status).toBe("CANCELLED");
    expect(afterCancel.assignmentVersion).toBe(2);

    // Online attempt by rep1 on reassigned visit is rejected 403 FORBIDDEN
    await expect(
      recordVisitEvent(prisma, org1.rep1, vReassign.id, {
        clientEventId: "evt-online-wrong-rep",
        eventType: "CHECK_IN",
        method: "GPS",
        locationStatus: "CAPTURED",
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
      }),
    ).rejects.toThrow(/another team member/i);

    // Offline sync by rep1 surfaces VISIT_REASSIGNED conflict for review instead of overwriting
    const syncReassign = await recordVisitEvent(prisma, org1.rep1, vReassign.id, {
      clientEventId: "evt-off-reassigned",
      eventType: "CHECK_IN",
      method: "GPS",
      isOfflineSync: true,
      expectedAssignmentVersion: 1,
      capturedAtUtc: "2027-01-08T04:30:00.000Z",
      locationStatus: "CAPTURED",
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 10,
    });
    expect(syncReassign.verificationStatus).toBe("NEEDS_REVIEW");
    expect(syncReassign.conflictCode).toBe("VISIT_REASSIGNED");
    expect(syncReassign.event.capturedAtUtc.toISOString()).toBe("2027-01-08T04:30:00.000Z");

    // Offline sync by rep1 on cancelled visit surfaces VISIT_CANCELLED conflict & leaves CANCELLED intact
    const syncCancel = await recordVisitEvent(prisma, org1.rep1, vCancel.id, {
      clientEventId: "evt-off-cancelled",
      eventType: "CHECK_IN",
      method: "GPS",
      isOfflineSync: true,
      expectedAssignmentVersion: 1,
      capturedAtUtc: "2027-01-09T04:30:00.000Z",
      locationStatus: "CAPTURED",
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 10,
    });
    expect(syncCancel.verificationStatus).toBe("NEEDS_REVIEW");
    expect(syncCancel.conflictCode).toBe("VISIT_CANCELLED");

    const stillCancelled = await getVisitDetailForActor(prisma, org1.mgrA, vCancel.id);
    expect(stillCancelled.status).toBe("CANCELLED");

    // Cross-branch denial (Manager B cannot view/list/review Branch A visit)
    await expect(getVisitDetailForActor(prisma, org1.mgrB, vReassign.id)).rejects.toThrow(
      /assigned branch/i,
    );
    const mgrBData = await listFieldAdminData(prisma, org1.mgrB);
    expect(mgrBData.visits).toHaveLength(0);

    // Rep cannot access manager board or another rep's visits
    await expect(listFieldAdminData(prisma, org1.rep1)).rejects.toThrow(/field management/i);
    const rep1List = await listMyVisitsForActor(prisma, org1.rep1);
    expect(rep1List.linked).toBe(true);
    expect(rep1List.visits.find((v) => v.id === vReassign.id)).toBeUndefined();

    // Cross-org isolation (Org 2 owner cannot read Org 1 visit)
    await expect(getVisitDetailForActor(prisma, org2.owner, vReassign.id)).rejects.toThrow(
      /not found/i,
    );

    // Audit trail recorded reassignment & cancellation
    const audits = await withTenantContext(prisma, org1.orgId, (tx) =>
      tx.systemAuditEvent.findMany({
        where: {
          organizationId: org1.orgId,
          action: { in: ["field.visit_reassigned", "field.visit_cancelled"] },
        },
      }),
    );
    expect(audits).toHaveLength(2);
  });

  it("blocks field operations when field_sales capability is disabled", async () => {
    const disabledOrg = await setupOrg("disabled", false);
    await expect(
      createFieldTerritory(prisma, disabledOrg.owner, {
        code: "BLOCK",
        name: "Blocked Zone",
      }),
    ).rejects.toThrow();
  });
});
