/**
 * POS Attendance Adapter Contract & Sandbox Implementation (Phase 8).
 *
 * Isolates vendor-specific payload shapes behind `PosAttendanceAdapter`.
 * Live hardware / vendor connectors should be added ONLY when real test POS
 * devices and authorized vendor credentials are available.
 */

import { z } from "zod";

export interface NormalizedPosEvent {
  provider: string;
  externalEventId: string;
  externalDeviceId: string;
  externalEmployeeId: string;
  direction: "CLOCK_IN" | "CLOCK_OUT";
  capturedAtUtc: Date;
  rawPayload: Record<string, unknown>;
}

export interface PosAttendanceAdapter {
  readonly provider: string;
  parseBatch(rawBody: unknown): NormalizedPosEvent[];
}

export const sandboxPosEventSchema = z.object({
  eventId: z.string().trim().min(3).max(120),
  registerId: z.string().trim().min(2).max(80),
  staffCode: z.string().trim().min(1).max(80),
  action: z.enum(["SHIFT_START", "SHIFT_END", "CLOCK_IN", "CLOCK_OUT"]),
  timestamp: z.string().datetime({ offset: true }),
  terminalLabel: z.string().trim().max(120).optional(),
});

export const sandboxPosBatchSchema = z.object({
  events: z.array(sandboxPosEventSchema).min(1).max(100),
});

/**
 * Reference sandbox/simulator POS adapter matching a typical retail/cafe register webhook.
 */
export class SandboxPosAdapter implements PosAttendanceAdapter {
  readonly provider = "SANDBOX_POS";

  parseBatch(rawBody: unknown): NormalizedPosEvent[] {
    const parsed = sandboxPosBatchSchema.parse(rawBody);
    return parsed.events.map((ev) => ({
      provider: this.provider,
      externalEventId: ev.eventId,
      externalDeviceId: ev.registerId,
      externalEmployeeId: ev.staffCode,
      direction:
        ev.action === "SHIFT_START" || ev.action === "CLOCK_IN"
          ? "CLOCK_IN"
          : "CLOCK_OUT",
      capturedAtUtc: new Date(ev.timestamp),
      rawPayload: ev as unknown as Record<string, unknown>,
    }));
  }
}

export function getPosAdapter(provider = "SANDBOX_POS"): PosAttendanceAdapter {
  if (provider === "SANDBOX_POS") return new SandboxPosAdapter();
  throw new Error(`Unsupported POS provider adapter: "${provider}".`);
}
