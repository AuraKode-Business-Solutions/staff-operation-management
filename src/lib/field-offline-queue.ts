/**
 * IndexedDB offline outbox for Phase 11 Field Visits.
 *
 * Mirrors Phase 8's kiosk outbox pattern:
 * - Survives reloads and reconnects.
 * - Preserves `capturedAtUtc` alongside server `receivedAtUtc`.
 * - Tracks explicit UI statuses: SAVED_LOCAL ("Saved on this device"),
 *   SYNCED ("Synced"), NEEDS_REVIEW ("Needs review"), REJECTED ("Rejected").
 * - Clears plaintext QR tokens immediately once processed by the server.
 */

export type FieldOutboxStatus =
  | "SAVED_LOCAL"
  | "SYNCED"
  | "NEEDS_REVIEW"
  | "REJECTED";

export interface FieldOutboxItem {
  clientEventId: string;
  visitId: string;
  siteName: string;
  expectedAssignmentVersion: number;
  eventType: "CHECK_IN" | "CHECK_OUT";
  method: "GPS" | "SITE_QR" | "MANUAL";
  locationStatus: "CAPTURED" | "PERMISSION_DENIED" | "UNAVAILABLE";
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  siteQrCode?: string;
  photoDataUrl?: string;
  signOffName?: string;
  note?: string;
  isSimulatedLocation?: boolean;
  capturedAtUtc: string;
  receivedAtUtc?: string;
  status: FieldOutboxStatus;
  reason?: string;
}

const DB_NAME = "staff_ops_field_outbox_v1";
const STORE_NAME = "pending_visit_events";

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

export async function enqueueFieldEvent(item: FieldOutboxItem): Promise<void> {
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

export async function listFieldOutbox(): Promise<FieldOutboxItem[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as FieldOutboxItem[]) ?? [];
      rows.sort((a, b) => b.capturedAtUtc.localeCompare(a.capturedAtUtc));
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function updateFieldOutboxItem(
  clientEventId: string,
  patch: Partial<FieldOutboxItem>,
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(clientEventId);
    getReq.onsuccess = () => {
      const existing = getReq.result as FieldOutboxItem | undefined;
      if (existing) {
        const next: FieldOutboxItem = { ...existing, ...patch };
        if (next.status !== "SAVED_LOCAL") {
          delete next.siteQrCode;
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
