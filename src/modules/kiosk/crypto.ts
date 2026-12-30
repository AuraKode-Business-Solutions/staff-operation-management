/**
 * Cryptographic & pure validation helpers for Phase 8 shared kiosks,
 * employee PINs/badges, pairing codes, and POS API keys.
 *
 * - PINs use salted `crypto.scryptSync` with constant-time verification.
 * - Opaque tokens, pairing codes, badges, and API keys store SHA-256 hashes only.
 * - Plaintext secrets are NEVER logged or persisted in the database.
 */

import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // avoids 0/O/1/I ambiguity
export const KIOSK_MAX_FAILED_ATTEMPTS = 5;
export const KIOSK_LOCKOUT_MINUTES = 5;

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function normalizePairingCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function generatePairingCode(): string {
  const bytes = randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    chars += PAIRING_ALPHABET[bytes[i]! % PAIRING_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

export function generateOpaqueToken(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

export function hashEmployeePin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyEmployeePin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = scryptSync(pin, salt, 32);
    const expected = Buffer.from(hex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function normalizeBadgeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function hashBadgeCode(raw: string): string {
  return sha256Hex(`badge:${normalizeBadgeCode(raw)}`);
}

export function maskBadgeLast4(raw: string): string {
  const norm = normalizeBadgeCode(raw);
  return norm.length <= 4 ? norm : `••${norm.slice(-4)}`;
}

/**
 * Pure conflict check for offline kiosk punch sync against an existing open/closed session.
 */
export function detectOfflinePunchConflict(params: {
  direction: "CLOCK_IN" | "CLOCK_OUT";
  capturedAtUtc: Date;
  openSessionClockInAt: Date | null;
  lastClosedPunchAt: Date | null;
  lastClosedDirection: "CLOCK_IN" | "CLOCK_OUT" | null;
}): { conflict: boolean; reason: string | null } {
  if (params.direction === "CLOCK_IN" && params.openSessionClockInAt) {
    return {
      conflict: true,
      reason: `Already clocked in online at ${params.openSessionClockInAt.toISOString()} before this offline punch synced.`,
    };
  }
  if (params.direction === "CLOCK_OUT" && !params.openSessionClockInAt) {
    return {
      conflict: true,
      reason:
        "No matching open clock-in session exists on the server for this offline clock-out.",
    };
  }
  if (
    params.lastClosedPunchAt &&
    params.capturedAtUtc.getTime() < params.lastClosedPunchAt.getTime() &&
    params.direction === params.lastClosedDirection
  ) {
    return {
      conflict: true,
      reason: `Captured earlier than an already-recorded ${params.lastClosedDirection} event (${params.lastClosedPunchAt.toISOString()}).`,
    };
  }
  return { conflict: false, reason: null };
}
