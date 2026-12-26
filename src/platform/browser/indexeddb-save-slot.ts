/** Keyed browser save slots per selected module, backed by atomic IndexedDB
 * transactions. Each operation touches exactly one record, so a failed write
 * or delete can never disturb another slot. */
import type { AppStore } from '../../app/app-store';

/**
 * Version 1 kept a single record under the key `active`. Version 2 keeps the
 * same object store but stores one record per module-declared slot ID, and
 * moves the old record into the first slot while upgrading.
 */
const DATABASE_VERSION = 2;
const STORE_NAME = 'slots';
const LEGACY_SLOT_KEY = 'active';

/** One listed slot. A record that is present but not a string is unreadable. */
export type StoredSaveSlot =
  | { readonly id: string; readonly kind: 'empty' }
  | { readonly id: string; readonly kind: 'stored'; readonly json: string }
  | { readonly id: string; readonly kind: 'unreadable' };

/** JSON-only storage contract. save-snapshot.ts owns save validation. */
export interface SaveSlotStorage {
  /** Every declared slot in display order, read in one transaction. */
  list(): Promise<readonly StoredSaveSlot[]>;
  /** Null for an empty slot; a non-string record is rejected as invalid data. */
  read(id: string): Promise<string | null>;
  write(id: string, json: string): Promise<void>;
  remove(id: string): Promise<void>;
}

function storageError(context: string, cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause ?? 'unknown error');
  return new Error(`${context}: ${detail}`);
}

/**
 * Open a module-scoped database on demand. Connections close after each
 * operation so a future schema upgrade cannot be held open by an idle scene.
 * `slotIds` lists the module's slots in display order; the first receives the
 * record kept by the single-slot layout.
 */
export function createIndexedDbSaveSlots(
  moduleId: string,
  slotIds: readonly string[],
  factory?: IDBFactory | null
): SaveSlotStorage {
  if (slotIds.length === 0 || new Set(slotIds).size !== slotIds.length)
    throw new Error('Browser save storage needs distinct slot IDs.');
  const databaseName = `project-x-save-${moduleId}`;
  const firstSlotId = slotIds[0]!;
  const requireSlot = (id: string) => {
    if (!slotIds.includes(id)) throw new Error(`Unknown save slot ${id}.`);
  };
  const browserFactory = (): IDBFactory => {
    try {
      const selected = factory === undefined ? globalThis.indexedDB : factory;
      if (selected) return selected;
    } catch (error) {
      throw storageError('Browser save storage is unavailable', error);
    }
    throw new Error('Browser save storage is unavailable.');
  };
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = browserFactory().open(databaseName, DATABASE_VERSION);
      } catch (error) {
        reject(storageError('Could not open browser save storage', error));
        return;
      }
      let blocked = false;
      request.onupgradeneeded = event => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME);
          return;
        }
        // The move runs inside the upgrade transaction: if it aborts, the
        // database stays at version 1 with the old record untouched.
        if (event.oldVersion >= 2 || firstSlotId === LEGACY_SLOT_KEY) return;
        const store = request.transaction!.objectStore(STORE_NAME);
        const legacy = store.get(LEGACY_SLOT_KEY);
        legacy.onsuccess = () => {
          if (legacy.result === undefined) return;
          store.put(legacy.result, firstSlotId);
          store.delete(LEGACY_SLOT_KEY);
        };
      };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Browser save storage upgrade is blocked by another open tab.'));
      };
      request.onerror = () => reject(storageError('Could not open browser save storage', request.error));
      request.onsuccess = () => {
        if (blocked) {
          request.result.close();
          return;
        }
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    });

  /** Run one transaction and settle only when it completes or aborts. */
  const transact = async <T>(
    mode: IDBTransactionMode,
    context: string,
    body: (store: IDBObjectStore) => () => T
  ): Promise<T> => {
    const database = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        let transaction: IDBTransaction | undefined;
        try {
          transaction = database.transaction(STORE_NAME, mode);
          const active = transaction;
          const result = body(active.objectStore(STORE_NAME));
          // A request success alone is insufficient; only oncomplete means the
          // change is durable within the browser's storage contract. An abort
          // keeps every record exactly as it was before this transaction.
          active.oncomplete = () => {
            try {
              resolve(result());
            } catch (error) {
              reject(error);
            }
          };
          // A failed request reaches the transaction as an error event before
          // the abort that follows it, when `transaction.error` may still be
          // empty. Keep the request's own error and settle only on the abort,
          // so the caller's lock is not released while the transaction runs.
          let requestError: unknown = null;
          active.onerror = event => {
            const target = event.target as IDBRequest | null;
            requestError ??= target && 'error' in target ? target.error : null;
          };
          active.onabort = () => {
            const cause = requestError ?? active.error;
            reject(storageError(requestError ? context : `${context} was aborted`, cause));
          };
        } catch (error) {
          if (transaction) {
            try {
              transaction.abort();
            } catch {
              /* Transaction may already be inactive. */
            }
          }
          reject(storageError(context, error));
        }
      });
    } finally {
      database.close();
    }
  };

  const slots: SaveSlotStorage = {
    list: () =>
      transact('readonly', 'Could not list save slots', store => {
        const requests = slotIds.map(id => ({ id, request: store.get(id) }));
        return () =>
          requests.map(({ id, request }): StoredSaveSlot => {
            const value: unknown = request.result;
            if (value === undefined) return { id, kind: 'empty' };
            if (typeof value !== 'string') return { id, kind: 'unreadable' };
            return { id, kind: 'stored', json: value };
          });
      }),
    read: async id => {
      requireSlot(id);
      const value = await transact('readonly', 'Could not read the save slot', store => {
        const request = store.get(id);
        return (): unknown => request.result;
      });
      if (value === undefined) return null;
      if (typeof value !== 'string') throw new Error('The saved slot contains invalid data.');
      return value;
    },
    write: async (id, json) => {
      requireSlot(id);
      await transact('readwrite', 'Could not write the save slot', store => {
        store.put(json, id);
        return () => undefined;
      });
    },
    remove: async id => {
      requireSlot(id);
      await transact('readwrite', 'Could not delete the save slot', store => {
        store.delete(id);
        return () => undefined;
      });
    },
  };
  return Object.freeze(slots);
}

/** Capture before opening storage; a failed write leaves the live game intact. */
export async function saveCurrentGame(store: AppStore, slots: SaveSlotStorage, slotId: string): Promise<void> {
  const snapshot = store.getState().captureSaveSnapshot();
  await slots.write(slotId, JSON.stringify(snapshot));
}

/** Parse stored text as unknown input for snapshot validation. */
export function parseStoredJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch (error) {
    throw storageError('The saved slot is not valid JSON', error);
  }
}

/**
 * Read data first, then let the store validate and publish one restored session.
 * Empty storage returns false; malformed/incompatible data throws and leaves
 * the current game untouched for the save panel to report to the player.
 */
export async function loadCurrentGame(store: AppStore, slots: SaveSlotStorage, slotId: string): Promise<boolean> {
  const json = await slots.read(slotId);
  if (json === null) return false;
  store.getState().restoreSaveSnapshot(parseStoredJson(json));
  return true;
}
