/**
 * Cross-tab browser notification deduplication: multiple tabs on the same origin receive the
 * same realtime event simultaneously, and only one tab may actually show the system notification.
 * Claiming must be atomic (IndexedDB unique-key add); otherwise read-then-write lets both tabs succeed under concurrency.
 *
 * Only the dedup ID and creation time are persisted — no notification body or credentials; records are pruned after 7 days.
 */

const DB_NAME = 'autowonder-browser-notifications';
const DB_VERSION = 1;
const STORE_NAME = 'claims';
export const CLAIM_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface ClaimRecord {
  key: string;
  createdAt: number;
}

export interface ClaimStore {
  /** Atomic write; returns false when the key already exists or storage is unavailable. */
  add(record: ClaimRecord): Promise<boolean>;
  /** Prunes expired records, best-effort. */
  prune(cutoff: number): Promise<void>;
}

export function notificationClaimKey(workspaceId: number, userId: number, notificationId: number): string {
  return `notification:${workspaceId}:${userId}:${notificationId}`;
}

export function clarificationClaimKey(
  workspaceId: number,
  userId: number,
  workitemId: number | string,
  conversationId: number | string,
  requestId: string,
): string {
  return `clarification:${workspaceId}:${userId}:${workitemId}:${conversationId}:${requestId}`;
}

let defaultStore: ClaimStore | null | undefined;

function getDefaultClaimStore(): ClaimStore | null {
  if (defaultStore === undefined) {
    defaultStore = createIndexedDbClaimStore(
      typeof globalThis.indexedDB === 'undefined' ? undefined : globalThis.indexedDB,
    );
  }
  return defaultStore;
}

/**
 * Claims a dedup key. Returns false when storage is unavailable, the key already exists, or on
 * any error; the caller then skips the browser notification but keeps normal in-app behavior.
 */
export async function claimBrowserNotification(
  key: string,
  now: number,
  store: ClaimStore | null = getDefaultClaimStore(),
): Promise<boolean> {
  if (!key || !store) return false;
  let claimed = false;
  try {
    claimed = await store.add({ key, createdAt: now });
  } catch {
    return false;
  }
  if (!claimed) return false;
  try {
    await store.prune(now - CLAIM_RETENTION_MS);
  } catch {
    /* A prune failure does not affect an already successful claim */
  }
  return true;
}

export function createIndexedDbClaimStore(factory: IDBFactory | undefined): ClaimStore | null {
  if (!factory) return null;
  return {
    add(record: ClaimRecord) {
      return runTransaction(factory, (store, setResult) => {
        const request = store.add(record);
        request.onsuccess = () => setResult(true);
        // On a key conflict the transaction aborts, converging to false via the transaction's abort.
        request.onerror = () => setResult(false);
      });
    },
    async prune(cutoff: number) {
      await runTransaction(factory, (store, setResult) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            setResult(true);
            return;
          }
          const value = cursor.value as ClaimRecord | undefined;
          if (value && typeof value.createdAt === 'number' && value.createdAt < cutoff) {
            cursor.delete();
          }
          cursor.continue();
        };
        request.onerror = () => setResult(false);
      });
    },
  };
}

/**
 * Concurrent claims on the same origin share a single open/upgrade: separate opens would race
 * during the first upgrade, making the later claim fail and dropping one browser notification (AC07).
 * The connection is kept alive and reused, not closed per transaction.
 */
const sharedDatabases = new WeakMap<IDBFactory, Promise<IDBDatabase>>();

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      // Yield the connection on a version upgrade and drop the cache so the next claim reopens it.
      database.onversionchange = () => {
        try {
          database.close();
        } catch {
          /* ignore */
        }
        sharedDatabases.delete(factory);
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('indexeddb open failed'));
    request.onblocked = () => reject(new Error('indexeddb blocked'));
  });
}

function openSharedDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  const cached = sharedDatabases.get(factory);
  if (cached) return cached;
  const opening = openDatabase(factory).catch((error: unknown) => {
    // Do not cache a failed open; later claims can retry.
    sharedDatabases.delete(factory);
    throw error;
  });
  sharedDatabases.set(factory, opening);
  return opening;
}

function runTransaction(
  factory: IDBFactory,
  work: (store: IDBObjectStore, setResult: (value: boolean) => void) => void,
): Promise<boolean> {
  return openSharedDatabase(factory).then(
    (database) => new Promise<boolean>((resolve) => {
      let settled = false;
      let result = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(STORE_NAME, 'readwrite');
      } catch {
        finish(false);
        return;
      }
      transaction.oncomplete = () => finish(result);
      transaction.onerror = () => finish(false);
      transaction.onabort = () => finish(false);
      try {
        work(transaction.objectStore(STORE_NAME), (value) => {
          result = value;
        });
      } catch {
        result = false;
        try {
          transaction.abort();
        } catch {
          finish(false);
        }
      }
    }),
    () => false,
  );
}
