import { describe, expect, it } from "vitest";
import {
  detectOfflinePunchConflict,
  generatePairingCode,
  hashBadgeCode,
  hashEmployeePin,
  maskBadgeLast4,
  normalizePairingCode,
  verifyEmployeePin,
} from "@/modules/kiosk/crypto";
import { SandboxPosAdapter } from "@/modules/pos/adapter";

describe("Phase 8 unit: kiosk crypto, offline conflicts, and POS adapter", () => {
  it("hashes and verifies employee PINs with salted scrypt and constant-time check", () => {
    const h1 = hashEmployeePin("4829");
    const h2 = hashEmployeePin("4829");
    expect(h1).not.toBe(h2); // random salt per hash
    expect(verifyEmployeePin("4829", h1)).toBe(true);
    expect(verifyEmployeePin("4828", h1)).toBe(false);
    expect(verifyEmployeePin("4829", "invalid-hash")).toBe(false);
  });

  it("normalizes pairing codes and hashes/masks badge codes consistently", () => {
    const code = generatePairingCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(normalizePairingCode(code.toLowerCase())).toBe(code.replace("-", ""));

    expect(hashBadgeCode("bdg-1234")).toBe(hashBadgeCode(" BDG-1234 "));
    expect(maskBadgeLast4("BDG-BL001-9F42")).toBe("••9F42");
  });

  it("detects conflicting offline kiosk punches against online session state", () => {
    const c1 = detectOfflinePunchConflict({
      direction: "CLOCK_IN",
      capturedAtUtc: new Date("2027-01-10T03:30:00Z"),
      openSessionClockInAt: new Date("2027-01-10T03:45:00Z"),
      lastClosedPunchAt: null,
      lastClosedDirection: null,
    });
    expect(c1.conflict).toBe(true);

    const c2 = detectOfflinePunchConflict({
      direction: "CLOCK_OUT",
      capturedAtUtc: new Date("2027-01-10T11:30:00Z"),
      openSessionClockInAt: null,
      lastClosedPunchAt: null,
      lastClosedDirection: null,
    });
    expect(c2.conflict).toBe(true);

    const ok = detectOfflinePunchConflict({
      direction: "CLOCK_IN",
      capturedAtUtc: new Date("2027-01-10T03:30:00Z"),
      openSessionClockInAt: null,
      lastClosedPunchAt: new Date("2027-01-09T11:30:00Z"),
      lastClosedDirection: "CLOCK_OUT",
    });
    expect(ok.conflict).toBe(false);
  });

  it("parses sandbox POS register events into normalized attendance events", () => {
    const adapter = new SandboxPosAdapter();
    const events = adapter.parseBatch({
      events: [
        {
          eventId: "EVT-100",
          registerId: "POS-01",
          staffCode: "STAFF-A",
          action: "SHIFT_START",
          timestamp: "2027-01-10T09:00:00+05:30",
        },
        {
          eventId: "EVT-101",
          registerId: "POS-01",
          staffCode: "STAFF-A",
          action: "SHIFT_END",
          timestamp: "2027-01-10T17:00:00+05:30",
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0]!.direction).toBe("CLOCK_IN");
    expect(events[1]!.direction).toBe("CLOCK_OUT");
    expect(events[0]!.capturedAtUtc.toISOString()).toBe("2027-01-10T03:30:00.000Z");
  });
});
