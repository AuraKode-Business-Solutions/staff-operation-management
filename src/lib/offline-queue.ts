/**
 * Minimal browser IndexedDB outbox for offline kiosk attendance capture (Phase 8).
 *
 * - Survives reloads and browser restarts.
 * - Preserves original `capturedAtUtc` alongside server `receivedAtUtc` after sync.
 * - Clears plaintext PIN/badge secret immediately once synced or reviewed!
 * - Tracks explicit UI states: SAVED_LOCAL ("Saved on this device"), SYNCED, NEEDS_REVIEW, REJECTED.
 */

export type OutboxItemStatus =
  | "SAVED_LOCAL"
  | "SYNCED"
  | "NEEDS_REVIEW"
  | "REJECTED";

export interface OutboxPunchItem {
  clientEventId: string;
  direction: "CLOCK_IN" | "CLOCK_OUT";
  credentialType: "PIN" | "BADGE";
  employeeCode?: string;
  /** Cleared as soon as the server accepts/reviews the event! */
  secret?: string;
  capturedAtUtc: string;
  receivedAtUtc?: string;
  status: OutboxItemStatus;
  reason?: string;
}

const DB_NAME = "staff_ops_kiosk_outbox_v1";
const STORE_NAME = "pending_punches";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "clientEventId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflinePunch(item: OutboxPunchItem): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function listOutboxPunches(): Promise<OutboxPunchItem[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as OutboxPunchItem[]) ?? [];
      rows.sort((a, b) => b.capturedAtUtc.localeCompare(a.capturedAtUtc));
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function updateOutboxPunch(
  clientEventId: string,
  patch: Partial<OutboxPunchItem>,
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(clientEventId);
    getReq.onsuccess = () => {
      const existing = getReq.result as OutboxPunchItem | undefined;
      if (existing) {
        const next: OutboxPunchItem = { ...existing, ...patch };
        if (next.status !== "SAVED_LOCAL") {
          delete next.secret;
        }
        store.put(next);
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
