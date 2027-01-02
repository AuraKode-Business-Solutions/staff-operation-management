/**
 * Lightweight in-process pub/sub bus for scoped inbox change signals.
 *
 * Signals intentionally carry NO PII or request payloads. Connected SSE clients
 * receive only a minimal change hint filtered to their active organization and
 * permitted branch scope, then refetch through authorized REST endpoints.
 */

import { EventEmitter } from "node:events";
import type { OrganizationRole } from "@prisma/client";

export type InboxEntityType =
  | "leave_request"
  | "attendance_review_request"
  | "shift_swap_request"
  | "notification";

export type InboxChangeAction =
  | "created"
  | "updated"
  | "approved"
  | "rejected"
  | "cancelled"
  | "withdrawn"
  | "cancel_requested"
  | "read";

export interface InboxChangeEvent {
  organizationId: string;
  workplaceId: string | null;
  entityType: InboxEntityType;
  entityId: string;
  action: InboxChangeAction;
  /** Optional explicit user allowlist (used for per-user read-state sync or employee updates). */
  recipientUserIds?: string[];
  at: string;
}

export interface StreamActorScope {
  userId: string;
  organizationId: string;
  role: OrganizationRole;
  workplaceId: string | null;
}

const EVENT_NAME = "inbox_change";

const globalForRealtime = globalThis as unknown as {
  staffOpsInboxBus?: EventEmitter;
};

function getBus(): EventEmitter {
  if (!globalForRealtime.staffOpsInboxBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(500);
    globalForRealtime.staffOpsInboxBus = bus;
  }
  return globalForRealtime.staffOpsInboxBus;
}

export function publishInboxChange(
  event: Omit<InboxChangeEvent, "at"> & { at?: string },
): void {
  const payload: InboxChangeEvent = {
    ...event,
    at: event.at ?? new Date().toISOString(),
  };
  getBus().emit(EVENT_NAME, payload);
}

/**
 * Defers publishing briefly so callers invoking inside a Prisma transaction
 * don't wake SSE subscribers before PostgreSQL commits the row.
 */
export function publishInboxChangeDeferred(
  event: Omit<InboxChangeEvent, "at"> & { at?: string },
  delayMs = 60,
): void {
  setTimeout(() => {
    publishInboxChange(event);
  }, delayMs);
}

/**
 * Strictly gates whether a change signal may be sent to an SSE subscriber.
 */
export function shouldDeliverInboxEvent(
  event: InboxChangeEvent,
  actor: StreamActorScope,
): boolean {
  if (event.organizationId !== actor.organizationId) {
    return false;
  }

  if (event.recipientUserIds && event.recipientUserIds.length > 0) {
    return event.recipientUserIds.includes(actor.userId);
  }

  if (actor.role === "OWNER" || actor.role === "ADMIN" || actor.role === "HR_PAYROLL") {
    return true;
  }

  if (actor.role === "MANAGER") {
    if (!actor.workplaceId) return false;
    return event.workplaceId === actor.workplaceId;
  }

  // Employees / field reps / finance only receive explicitly targeted notifications.
  return false;
}

export function subscribeInboxChanges(
  handler: (event: InboxChangeEvent) => void,
): () => void {
  const bus = getBus();
  bus.on(EVENT_NAME, handler);
  return () => {
    bus.off(EVENT_NAME, handler);
  };
}
