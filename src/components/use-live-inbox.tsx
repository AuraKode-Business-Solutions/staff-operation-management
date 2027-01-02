"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type LiveInboxEntityType =
  | "leave_request"
  | "attendance_review_request"
  | "shift_swap_request"
  | "notification";

export interface LiveInboxEventHint {
  entityType: LiveInboxEntityType;
  entityId: string;
  action: string;
  at: string;
}

export interface InboxBadgeSummary {
  unreadCount: number;
  pendingCount: number;
  pendingAttendanceCount: number;
  pendingLeaveCount: number;
  unreadByEntityKey: Record<string, number>;
}

interface LiveInboxContextValue extends InboxBadgeSummary {
  enabled: boolean;
  connected: boolean;
  /** Increments on every live change signal, reconnect, or tab focus so pages refetch cleanly. */
  version: number;
  lastEvent: LiveInboxEventHint | null;
  refreshSummary: () => Promise<void>;
  markItemRead: (
    entityType: Exclude<LiveInboxEntityType, "notification">,
    entityId: string,
  ) => Promise<void>;
  markAllRead: () => Promise<void>;
}

const EMPTY_SUMMARY: InboxBadgeSummary = {
  unreadCount: 0,
  pendingCount: 0,
  pendingAttendanceCount: 0,
  pendingLeaveCount: 0,
  unreadByEntityKey: {},
};

const LiveInboxContext = createContext<LiveInboxContextValue>({
  ...EMPTY_SUMMARY,
  enabled: false,
  connected: false,
  version: 0,
  lastEvent: null,
  refreshSummary: async () => {},
  markItemRead: async () => {},
  markAllRead: async () => {},
});

export function useInboxContext(): LiveInboxContextValue {
  return useContext(LiveInboxContext);
}

export function formatBadgeCount(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}

export function formatInboxAriaLabel(unreadCount: number): string {
  if (unreadCount <= 0) return "Inbox";
  if (unreadCount === 1) return "Inbox, 1 unread notification.";
  return `Inbox, ${unreadCount} unread notifications.`;
}

export function LiveInboxProvider({
  enabled,
  organizationId,
  children,
}: {
  enabled: boolean;
  organizationId: string;
  children: ReactNode;
}) {
  const [summary, setSummary] = useState<InboxBadgeSummary>(EMPTY_SUMMARY);
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState(0);
  const [lastEvent, setLastEvent] = useState<LiveInboxEventHint | null>(null);

  const scopeRef = useRef(organizationId);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);

  const refreshSummary = useCallback(async () => {
    if (!enabled) {
      setSummary(EMPTY_SUMMARY);
      return;
    }
    if (inFlightRef.current) {
      queuedRef.current = true;
      return;
    }
    const targetOrg = scopeRef.current;
    inFlightRef.current = true;
    try {
      const res = await fetch("/api/v1/inbox?summary=1", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as Partial<InboxBadgeSummary>;
      // Drop stale responses if org switched while request was in flight
      if (scopeRef.current !== targetOrg) return;
      setSummary({
        unreadCount: typeof body.unreadCount === "number" ? body.unreadCount : 0,
        pendingCount: typeof body.pendingCount === "number" ? body.pendingCount : 0,
        pendingAttendanceCount:
          typeof body.pendingAttendanceCount === "number"
            ? body.pendingAttendanceCount
            : 0,
        pendingLeaveCount:
          typeof body.pendingLeaveCount === "number" ? body.pendingLeaveCount : 0,
        unreadByEntityKey: body.unreadByEntityKey ?? {},
      });
    } catch {
      // Ignore transient network failures; reconnect/poll will retry.
    } finally {
      inFlightRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        void refreshSummary();
      }
    }
  }, [enabled]);

  const markItemRead = useCallback(
    async (
      entityType: Exclude<LiveInboxEntityType, "notification">,
      entityId: string,
    ) => {
      if (!enabled) return;
      const targetOrg = scopeRef.current;
      const entityKey = `${entityType}:${entityId}`;
      // Optimistically clear the unread state so "New" badge and nav count update immediately.
      setSummary((prev) => {
        if (!prev.unreadByEntityKey[entityKey]) return prev;
        const nextMap = { ...prev.unreadByEntityKey };
        delete nextMap[entityKey];
        return {
          ...prev,
          unreadByEntityKey: nextMap,
          unreadCount: Math.max(0, prev.unreadCount - 1),
        };
      });
      try {
        const res = await fetch("/api/v1/inbox/read", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ entityType, entityId }),
        });
        if (!res.ok) {
          void refreshSummary();
          return;
        }
        const body = (await res.json()) as Partial<InboxBadgeSummary>;
        if (scopeRef.current !== targetOrg) return;
        if (typeof body.unreadCount === "number") {
          setSummary({
            unreadCount: body.unreadCount,
            pendingCount:
              typeof body.pendingCount === "number" ? body.pendingCount : 0,
            pendingAttendanceCount:
              typeof body.pendingAttendanceCount === "number"
                ? body.pendingAttendanceCount
                : 0,
            pendingLeaveCount:
              typeof body.pendingLeaveCount === "number"
                ? body.pendingLeaveCount
                : 0,
            unreadByEntityKey: body.unreadByEntityKey ?? {},
          });
        }
      } catch {
        void refreshSummary();
      }
    },
    [enabled, refreshSummary],
  );

  const markAllRead = useCallback(async () => {
    if (!enabled) return;
    const targetOrg = scopeRef.current;
    try {
      const res = await fetch("/api/v1/inbox/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) return;
      const body = (await res.json()) as Partial<InboxBadgeSummary>;
      if (scopeRef.current !== targetOrg) return;
      if (typeof body.unreadCount === "number") {
        setSummary({
          unreadCount: body.unreadCount,
          pendingCount:
            typeof body.pendingCount === "number" ? body.pendingCount : 0,
          pendingAttendanceCount:
            typeof body.pendingAttendanceCount === "number"
              ? body.pendingAttendanceCount
              : 0,
          pendingLeaveCount:
            typeof body.pendingLeaveCount === "number"
              ? body.pendingLeaveCount
              : 0,
          unreadByEntityKey: body.unreadByEntityKey ?? {},
        });
        setVersion((v) => v + 1);
      }
    } catch {
      // Ignore transient network failures
    }
  }, [enabled]);

  useEffect(() => {
    scopeRef.current = organizationId;
    setSummary(EMPTY_SUMMARY);
    setConnected(false);
    setLastEvent(null);

    if (!enabled || !organizationId) {
      return;
    }

    let closed = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let es: EventSource | null = null;

    const startFallbackPolling = () => {
      if (pollTimer || closed) return;
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void refreshSummary();
          setVersion((v) => v + 1);
        }
      }, 5_000);
    };

    const stopFallbackPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    // Initial authorized fetch on mount / org switch
    void refreshSummary();

    if (typeof EventSource !== "undefined") {
      es = new EventSource("/api/v1/inbox/stream", { withCredentials: true });

      es.addEventListener("ready", () => {
        if (closed) return;
        setConnected(true);
        stopFallbackPolling();
        // Always resync on initial connect and every SSE reconnect
        void refreshSummary();
        setVersion((v) => v + 1);
      });

      es.addEventListener("inbox_change", (evt: MessageEvent) => {
        if (closed) return;
        try {
          const hint = JSON.parse(String(evt.data)) as LiveInboxEventHint;
          setLastEvent(hint);
        } catch {
          // Malformed hint still triggers a safe authorized refetch
        }
        void refreshSummary();
        setVersion((v) => v + 1);
      });

      es.onerror = () => {
        if (closed) return;
        setConnected(false);
        startFallbackPolling();
      };
    } else {
      startFallbackPolling();
    }

    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible" && !closed) {
        void refreshSummary();
        setVersion((v) => v + 1);
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      closed = true;
      stopFallbackPolling();
      if (es) {
        es.close();
        es = null;
      }
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [enabled, organizationId, refreshSummary]);

  return (
    <LiveInboxContext.Provider
      value={{
        ...summary,
        enabled,
        connected,
        version,
        lastEvent,
        refreshSummary,
        markItemRead,
        markAllRead,
      }}
    >
      {children}
    </LiveInboxContext.Provider>
  );
}
