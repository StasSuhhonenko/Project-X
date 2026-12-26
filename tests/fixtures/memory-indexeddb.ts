/** A small in-memory IndexedDB for storage tests. It models only what the save
 * adapter uses: versioned open with an upgrade transaction, one object store
 * per database, get/put/delete requests, and transactions that either commit
 * every change at completion or discard all of them on abort. Events fire
 * asynchronously, as in browsers. Not a general IndexedDB implementation. */

type Records = Map<string, unknown>;
interface Database {
  version: number;
  stores: Map<string, Records>;
}

type Handler = ((event: never) => void) | null;
interface FakeRequest {
  result: unknown;
  error: Error | null;
  onsuccess: Handler;
  onerror: Handler;
}

const fire = (handler: Handler, event: unknown = {}) => (handler as ((event: unknown) => void) | null)?.(event);

/** Which transaction kind the next injected failure aborts. */
export type InjectedFailure = 'readwrite' | 'upgrade';

export function createMemoryIndexedDb() {
  const databases = new Map<string, Database>();
  let failNext: InjectedFailure | null = null;
  let failNextRequest = false;

  /** Run queued requests in order against a working copy, then commit or discard. */
  const createTransaction = (
    stores: Map<string, Records>,
    kind: 'readonly' | 'readwrite' | 'upgrade',
    onSettled?: (committed: boolean, error: Error | null) => void
  ) => {
    const working = new Map([...stores].map(([name, records]) => [name, new Map(records)]));
    const queue: { run: (records: Records) => unknown; request: FakeRequest; store: string }[] = [];
    let aborted = false;
    const transaction = {
      error: null as Error | null,
      oncomplete: null as Handler,
      onabort: null as Handler,
      onerror: null as Handler,
      objectStore: (name: string) => {
        if (!working.has(name)) throw new Error(`NotFoundError: ${name}`);
        const enqueue = (run: (records: Records) => unknown): FakeRequest => {
          if (aborted) throw new Error('TransactionInactiveError');
          const request: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
          queue.push({ run, request, store: name });
          return request;
        };
        return {
          get: (key: string) => enqueue(records => records.get(key)),
          put: (value: unknown, key: string) => {
            if (kind === 'readonly') throw new Error('ReadOnlyError');
            return enqueue(records => {
              records.set(key, value);
              return key;
            });
          },
          delete: (key: string) => {
            if (kind === 'readonly') throw new Error('ReadOnlyError');
            return enqueue(records => {
              records.delete(key);
              return undefined;
            });
          },
        };
      },
      abort: () => {
        aborted = true;
      },
      /** Upgrade transactions may add stores while running. */
      createStore: (name: string) => {
        working.set(name, new Map());
      },
      working,
    };
    const settle = () => {
      // Requests may queue further requests from their success handlers.
      while (queue.length > 0 && !aborted) {
        const { run, request, store } = queue.shift()!;
        if (failNextRequest && kind === 'readwrite') {
          // As in browsers: the request error bubbles to the transaction while
          // `transaction.error` is still empty, then the transaction aborts.
          failNextRequest = false;
          request.error = new Error('ConstraintError: injected request failure');
          fire(request.onerror, { target: request });
          fire(transaction.onerror, { target: request });
          aborted = true;
          transaction.error = request.error;
          break;
        }
        request.result = run(working.get(store)!);
        fire(request.onsuccess);
      }
      if (!aborted && failNext !== null && failNext === kind) {
        failNext = null;
        aborted = true;
        transaction.error = new Error('QuotaExceededError: injected failure');
      }
      if (aborted) {
        fire(transaction.onabort);
        onSettled?.(false, transaction.error);
        return;
      }
      stores.clear();
      working.forEach((records, name) => stores.set(name, records));
      fire(transaction.oncomplete);
      onSettled?.(true, null);
    };
    return { transaction, settle };
  };

  const createConnection = (database: Database) => ({
    onversionchange: null as Handler,
    objectStoreNames: { contains: (name: string) => database.stores.has(name) },
    transaction: (name: string, mode: 'readonly' | 'readwrite') => {
      if (!database.stores.has(name)) throw new Error(`NotFoundError: ${name}`);
      const { transaction, settle } = createTransaction(database.stores, mode);
      setTimeout(settle, 0);
      return transaction;
    },
    close: () => {},
  });

  const factory = {
    open: (name: string, version: number) => {
      const request = {
        result: undefined as unknown,
        error: null as Error | null,
        transaction: null as unknown,
        onsuccess: null as Handler,
        onerror: null as Handler,
        onblocked: null as Handler,
        onupgradeneeded: null as Handler,
      };
      setTimeout(() => {
        const existing = databases.get(name) ?? { version: 0, stores: new Map<string, Records>() };
        if (version < existing.version) {
          request.error = new Error('VersionError');
          fire(request.onerror);
          return;
        }
        const succeed = (database: Database) => {
          databases.set(name, database);
          request.result = createConnection(database);
          fire(request.onsuccess);
        };
        if (version === existing.version) {
          succeed(existing);
          return;
        }
        // The upgrade works on a copy so an abort leaves the old version intact.
        const upgraded: Database = {
          version,
          stores: new Map([...existing.stores].map(([store, records]) => [store, new Map(records)])),
        };
        const { transaction, settle } = createTransaction(upgraded.stores, 'upgrade', (committed, error) => {
          if (!committed) {
            request.error = error ?? new Error('AbortError');
            fire(request.onerror);
            return;
          }
          succeed(upgraded);
        });
        request.transaction = transaction;
        request.result = {
          objectStoreNames: { contains: (store: string) => transaction.working.has(store) },
          createObjectStore: (store: string) => transaction.createStore(store),
        };
        fire(request.onupgradeneeded, { oldVersion: existing.version });
        settle();
      }, 0);
      return request;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    /** Seed or inspect raw records, e.g. a version 1 database. */
    seed: (name: string, version: number, records: Record<string, unknown>) => {
      databases.set(name, { version, stores: new Map([['slots', new Map(Object.entries(records))]]) });
    },
    records: (name: string): Record<string, unknown> =>
      Object.fromEntries(databases.get(name)?.stores.get('slots') ?? new Map()),
    version: (name: string) => databases.get(name)?.version ?? 0,
    /** Fail the next read-write request; its error event precedes the abort. */
    failNextRequest: () => {
      failNextRequest = true;
    },
    /** Abort the next transaction of this kind after its requests have run. */
    failNext: (kind: InjectedFailure) => {
      failNext = kind;
    },
  };
}
