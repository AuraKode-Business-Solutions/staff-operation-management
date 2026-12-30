import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorScope } from "@/modules/auth/permissions";
import { createEmployee } from "@/modules/directory/service";
import {
  createKioskDevice,
  issueNewPairingCode,
  pairKioskDevice,
  revokeKioskDevice,
  setEmployeeKioskCredential,
  submitOnlineKioskPunch,
  syncOfflineKioskBatch,
} from "@/modules/kiosk/service";
import {
  createOrganizationWithOwner,
  updateOrganizationCapabilities,
} from "@/modules/organizations/service";
import {
  createPosDeviceMapping,
  createPosEmployeeMapping,
  ingestPosAttendanceBatch,
} from "@/modules/pos/service";
import { createConfiguredWorkplace } from "@/modules/workplaces/service";
import { withTenantContext } from "@/server/tenant";

const prisma = new PrismaClient();

describe("Phase 8 integration: kiosk pairing, PIN/badge, rate limit lockout, offline sync, revocation, and POS adapter", () => {
  const orgIds: string[] = [];
  const userIds: string[] = [];

  let orgId: string;
  let ownerActor: ActorScope;
  let mgrAActor: ActorScope;
  let branchAId: string;
  let branchBId: string;
  let empAId: string;
  let empA2Id: string;
  let empBId: string;
  let deviceAId: string;
  let deviceAToken: string;
  let deviceBId: string;

  beforeAll(async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const makeUser = async (tag: string) => {
      const u = await prisma.userAccount.create({
        data: {
          id: randomUUID(),
          email: `p8-${tag}-${suffix}@test.invalid`,
          displayName: `P8 ${tag}`,
          emailVerified: true,
          isSynthetic: true,
        },
      });
      userIds.push(u.id);
      return u;
    };

    const ownerUser = await makeUser("owner");
    const mgrAUser = await makeUser("mgra");
    const ownerSess = await prisma.authSession.create({
      data: {
        id: randomUUID(),
        userId: ownerUser.id,
        token: `tok-p8-${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const org = await createOrganizationWithOwner(
      prisma,
      {
        name: `P8 Kiosk Org ${suffix}`,
        slug: `p8-kiosk-${suffix}`,
        industryTemplate: "RETAIL",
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
        { key: "kiosk", enabled: true },
        { key: "shifts", enabled: true },
        { key: "breaks", enabled: true },
      ],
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
      permittedAttendanceMethods: ["KIOSK", "GEOFENCE"],
    });
    const branchB = await createConfiguredWorkplace(prisma, ownerActor, {
      code: "BR-B",
      name: "Branch B",
      type: "RETAIL_BRANCH",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 13.0,
      longitude: 77.6,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["KIOSK"],
    });
    branchAId = branchA.id;
    branchBId = branchB.id;

    await withTenantContext(prisma, orgId, async (tx) => {
      await tx.organizationMembership.create({
        data: {
          id: randomUUID(),
          organizationId: orgId,
          userId: mgrAUser.id,
          role: "MANAGER",
          workplaceId: branchAId,
          status: "ACTIVE",
        },
      });
    });
    mgrAActor = {
      userId: mgrAUser.id,
      organizationId: orgId,
      role: "MANAGER",
      workplaceId: branchAId,
    };

    empAId = (
      await createEmployee(prisma, ownerActor, {
        employeeCode: "K-001",
        fullName: "Alice Kiosk",
        email: `p8-a-${suffix}@test.invalid`,
        employmentType: "FULL_TIME",
        primaryWorkplaceId: branchAId,
        joinDate: "2026-01-01",
      })
    ).id;
    empA2Id = (
      await createEmployee(prisma, ownerActor, {
        employeeCode: "K-002",
        fullName: "Bob Kiosk",
        email: `p8-a2-${suffix}@test.invalid`,
        employmentType: "FULL_TIME",
        primaryWorkplaceId: branchAId,
        joinDate: "2026-01-01",
      })
    ).id;
    empBId = (
      await createEmployee(prisma, ownerActor, {
        employeeCode: "K-003",
        fullName: "Charlie Other Branch",
        email: `p8-b-${suffix}@test.invalid`,
        employmentType: "FULL_TIME",
        primaryWorkplaceId: branchBId,
        joinDate: "2026-01-01",
      })
    ).id;

    await setEmployeeKioskCredential(prisma, ownerActor, {
      employeeId: empAId,
      pin: "1234",
      badgeCode: "BADGE-ALICE-01",
    });
    await setEmployeeKioskCredential(prisma, ownerActor, {
      employeeId: empA2Id,
      pin: "5678",
      badgeCode: "BADGE-BOB-02",
    });
    await setEmployeeKioskCredential(prisma, ownerActor, {
      employeeId: empBId,
      pin: "9999",
    });

    const devA = await createKioskDevice(prisma, mgrAActor, {
      workplaceId: branchAId,
      deviceCode: "KIOSK-A",
      label: "Branch A Counter",
    });
    deviceAId = devA.device.id;
    const pairedA = await pairKioskDevice(prisma, {
      pairingCode: devA.pairingCode,
    });
    deviceAToken = pairedA.deviceToken;

    const devB = await createKioskDevice(prisma, ownerActor, {
      workplaceId: branchBId,
      deviceCode: "KIOSK-B",
      label: "Branch B Counter",
    });
    deviceBId = devB.device.id;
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

  it("handles rapid consecutive punches by different employees, badge input, duplicate event IDs, and branch scope", async () => {
    // Alice (PIN) & Bob (Badge) punch concurrently at Branch A kiosk
    const [pAlice, pBob] = await Promise.all([
      submitOnlineKioskPunch(prisma, deviceAToken, {
        clientEventId: "evt-alice-in-1",
        direction: "CLOCK_IN",
        credentialType: "PIN",
        employeeCode: "K-001",
        secret: "1234",
      }),
      submitOnlineKioskPunch(prisma, deviceAToken, {
        clientEventId: "evt-bob-in-1",
        direction: "CLOCK_IN",
        credentialType: "BADGE",
        secret: "BADGE-BOB-02",
      }),
    ]);
    expect(pAlice.punchStatus).toBe("RECORDED");
    expect(pBob.punchStatus).toBe("RECORDED");

    // Duplicate retry of Alice's event ID does not duplicate
    const dup = await submitOnlineKioskPunch(prisma, deviceAToken, {
      clientEventId: "evt-alice-in-1",
      direction: "CLOCK_IN",
      credentialType: "PIN",
      employeeCode: "K-001",
      secret: "1234",
    });
    expect(dup.deduplicated).toBe(true);

    // Branch B employee is denied on Branch A kiosk
    await expect(
      submitOnlineKioskPunch(prisma, deviceAToken, {
        clientEventId: "evt-charlie-wrong-branch",
        direction: "CLOCK_IN",
        credentialType: "PIN",
        employeeCode: "K-003",
        secret: "9999",
      }),
    ).rejects.toThrow(/not authorized/i);

    // Branch A manager cannot revoke Branch B kiosk
    await expect(
      revokeKioskDevice(prisma, mgrAActor, deviceBId, "Unauthorized"),
    ).rejects.toThrow(/assigned to your branch/i);
  });

  it("enforces wrong-PIN lockout rate limiting", async () => {
    // 5 wrong attempts on Bob's PIN -> locks on attempt 5!
    for (let i = 0; i < 4; i += 1) {
      await expect(
        submitOnlineKioskPunch(prisma, deviceAToken, {
          clientEventId: `evt-badpin-${i}`,
          direction: "CLOCK_OUT",
          credentialType: "PIN",
          employeeCode: "K-002",
          secret: "0000",
        }),
      ).rejects.toThrow(/incorrect/i);
    }
    await expect(
      submitOnlineKioskPunch(prisma, deviceAToken, {
        clientEventId: "evt-badpin-lock",
        direction: "CLOCK_OUT",
        credentialType: "PIN",
        employeeCode: "K-002",
        secret: "0000",
      }),
    ).rejects.toThrow(/locked/i);

    // Reset Bob's credential so subsequent tests stay clean
    await setEmployeeKioskCredential(prisma, ownerActor, {
      employeeId: empA2Id,
      pin: "5678",
    });
  });

  it("handles offline sync: conflict with online event -> NEEDS_REVIEW, revoked device -> NEEDS_REVIEW, and deduplication", async () => {
    // Alice is ALREADY clocked in online! Syncing an offline CLOCK_IN must flag NEEDS_REVIEW
    const conflictSync = await syncOfflineKioskBatch(prisma, deviceAToken, {
      events: [
        {
          clientEventId: "evt-alice-offline-conflict",
          direction: "CLOCK_IN",
          credentialType: "PIN",
          employeeCode: "K-001",
          secret: "1234",
          capturedAtUtc: "2026-12-30T03:30:00Z",
        },
      ],
    });
    expect(conflictSync.results[0]?.status).toBe("NEEDS_REVIEW");

    // Revoke Branch A kiosk
    await revokeKioskDevice(prisma, mgrAActor, deviceAId, "Tablet replaced");

    // Online punch on revoked device MUST be blocked (403)
    await expect(
      submitOnlineKioskPunch(prisma, deviceAToken, {
        clientEventId: "evt-after-revoke",
        direction: "CLOCK_OUT",
        credentialType: "PIN",
        employeeCode: "K-001",
        secret: "1234",
      }),
    ).rejects.toThrow(/revoked/i);

    // Offline event captured before sync on a NOW-REVOKED kiosk routes to NEEDS_REVIEW (not dropped!)
    const revokedSync = await syncOfflineKioskBatch(prisma, deviceAToken, {
      events: [
        {
          clientEventId: "evt-bob-offline-revoked",
          direction: "CLOCK_OUT",
          credentialType: "PIN",
          employeeCode: "K-002",
          secret: "5678",
          capturedAtUtc: "2026-12-30T11:30:00Z",
        },
      ],
    });
    expect(revokedSync.results[0]?.status).toBe("NEEDS_REVIEW");
    expect(revokedSync.results[0]?.reason).toMatch(/revoked/i);

    // Re-issue pairing code so device A can be used if needed later
    await issueNewPairingCode(prisma, mgrAActor, deviceAId);
  });

  it("ingests POS adapter events, suppresses duplicates, rejects invalid mappings, and respects capability toggle", async () => {
    const { apiKey } = await createPosDeviceMapping(prisma, ownerActor, {
      provider: "SANDBOX_POS",
      externalDeviceId: "POS-REG-1",
      workplaceId: branchBId,
      deviceId: deviceBId,
    });
    await createPosEmployeeMapping(prisma, ownerActor, {
      provider: "SANDBOX_POS",
      externalEmployeeId: "POS-CH-1",
      employeeId: empBId,
    });

    const batchRes = await ingestPosAttendanceBatch(prisma, apiKey, {
      events: [
        {
          eventId: "POS-EVT-1",
          registerId: "POS-REG-1",
          staffCode: "POS-CH-1",
          action: "SHIFT_START",
          timestamp: "2026-12-30T09:00:00+05:30",
        },
        {
          eventId: "POS-EVT-1",
          registerId: "POS-REG-1",
          staffCode: "POS-CH-1",
          action: "SHIFT_START",
          timestamp: "2026-12-30T09:00:00+05:30",
        },
        {
          eventId: "POS-EVT-BAD-DEV",
          registerId: "POS-UNKNOWN",
          staffCode: "POS-CH-1",
          action: "SHIFT_START",
          timestamp: "2026-12-30T09:05:00+05:30",
        },
        {
          eventId: "POS-EVT-BAD-EMP",
          registerId: "POS-REG-1",
          staffCode: "POS-NO-SUCH-EMP",
          action: "SHIFT_START",
          timestamp: "2026-12-30T09:10:00+05:30",
        },
      ],
    });
    expect(batchRes.results[0]?.status).toBe("PROCESSED");
    expect(batchRes.results[1]?.status).toBe("DUPLICATE");
    expect(batchRes.results[2]?.status).toBe("REJECTED");
    expect(batchRes.results[3]?.status).toBe("REJECTED");

    // Verify disabling `kiosk` capability blocks new POS ingestion
    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "kiosk", enabled: false }],
    });
    await expect(
      ingestPosAttendanceBatch(prisma, apiKey, {
        events: [
          {
            eventId: "POS-EVT-CAP-OFF",
            registerId: "POS-REG-1",
            staffCode: "POS-CH-1",
            action: "SHIFT_END",
            timestamp: "2026-12-30T17:00:00+05:30",
          },
        ],
      }),
    ).rejects.toThrow(/disabled/i);

    await updateOrganizationCapabilities(prisma, ownerActor, {
      capabilities: [{ key: "kiosk", enabled: true }],
    });
  });
});
