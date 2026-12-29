// A small IndexedDB in memory, for tests: what the storage modules use — opening with or without a version, an upgrade
// that can be aborted, transactions that finish when nothing more is asked of them (and refuse what comes after),
// key ranges, indexes, and an `error` on a store's next puts to try what gives way when writing fails.
// `fakeIDB()` installs it as the global `indexedDB` and `IDBKeyRange`, and → itself: `dbs` (name → database) to seed
// and to look into.

const tick = () => new Promise((done) => setTimeout(done, 0));
const fail = (message, name) => Object.assign(new Error(message), { name });
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

// (a list of keys is not a query, and a browser that is asked for one answers with nothing: as this does)
const inRange = (key, r) =>
  r == null ? true
  : typeof r !== 'object' ? key === r
  : Array.isArray(r) ? false
  : r.only !== undefined ? key === r.only
  : (r.lower === undefined || (r.lowerOpen ? key > r.lower : key >= r.lower)) && (r.upper === undefined || (r.upperOpen ? key < r.upper : key <= r.upper));

const RANGES = {
  bound: (lower, upper, lowerOpen = false, upperOpen = false) => ({ lower, upper, lowerOpen, upperOpen }),
  only: (only) => ({ only }),
  lowerBound: (lower, lowerOpen = false) => ({ lower, lowerOpen }),
  upperBound: (upper, upperOpen = false) => ({ upper, upperOpen }),
};

export class FakeIDB {
  constructor() {
    this.dbs = new Map(); // name → { name, version, stores: Map(name → { keyPath, rows: Map, indexes: Map }) }
    this.failing = new Map(); // "db/store" → how many puts are still to fail
    this.writes = 0;
  }

  databases() {
    return Promise.resolve([...this.dbs.values()].map((d) => ({ name: d.name, version: d.version })));
  }

  /** Make the next `times` puts into a store fail, as a full disk would. */
  failPuts(db, store, times = Infinity) {
    this.failing.set(`${db}/${store}`, times);
  }

  open(name, version) {
    const req = new Request();
    tick().then(() => open(this, req, name, version));
    return req;
  }
}

class Request {
  constructor() {
    this.result = undefined;
    this.error = undefined;
  }
}

async function open(fake, req, name, version) {
  let db = fake.dbs.get(name);
  if (db && version != null && version < db.version) {
    req.error = fail(`The database ${name} is at a newer version`, 'VersionError');
    req.onerror && req.onerror(req.error);
    return;
  }
  const creating = !db;
  if (creating) {
    db = { name, version: version ?? 1, stores: new Map() };
    fake.dbs.set(name, db);
  }
  const conn = new Connection(fake, db);
  req.result = conn;
  if (!creating && (version == null || version === db.version)) return req.onsuccess && req.onsuccess();
  db.version = version ?? 1;
  const tx = new Transaction(fake, conn, [...db.stores.keys()], 'versionchange', true);
  req.transaction = tx;
  req.onupgradeneeded && req.onupgradeneeded();
  // (an upgrade is over when what was asked of it is done: a tick later nothing more can be)
  await tick();
  if (tx.pending === 0 && !tx.finished) tx.finish();
  await tx.settled;
  if (tx.error) {
    if (creating) fake.dbs.delete(name);
    else db.version = conn.version;
    req.error = tx.error;
    req.onerror && req.onerror(req.error);
    return;
  }
  conn.version = db.version;
  req.onsuccess && req.onsuccess();
}

class Connection {
  constructor(fake, db) {
    this.fake = fake;
    this.db = db;
    this.version = db.version;
    this.open = true;
    this.objectStoreNames = {
      contains: (n) => db.stores.has(n),
      get length() {
        return db.stores.size;
      },
      [Symbol.iterator]: () => db.stores.keys(),
    };
  }
  createObjectStore(name, { keyPath } = {}) {
    const store = { keyPath, rows: new Map(), indexes: new Map() };
    this.db.stores.set(name, store);
    return new Store(this, null, store);
  }
  deleteObjectStore(name) {
    this.db.stores.delete(name);
  }
  transaction(names, mode) {
    return new Transaction(this.fake, this, [].concat(names), mode, false);
  }
  close() {
    this.open = false;
  }
}

class Transaction {
  constructor(fake, conn, names, mode, upgrade) {
    this.fake = fake;
    this.conn = conn;
    this.names = names;
    this.mode = mode;
    this.upgrade = upgrade;
    this.pending = 0;
    this.error = null;
    this.finished = false;
    this.done = new Promise((done) => (this.settle = done));
  }
  get settled() {
    return this.done;
  }
  objectStore(name) {
    if (this.finished) throw fail('The transaction has finished', 'TransactionInactiveError');
    const store = this.conn.db.stores.get(name);
    if (!store) throw fail(`There is no store ${name}`, 'NotFoundError');
    if (!this.upgrade && !this.names.includes(name)) throw fail(`${name} is not in this transaction`, 'NotFoundError');
    return new Store(this, null, store, name);
  }
  createIndex() {}
  abort() {
    this.error = this.error || fail('The transaction was aborted', 'AbortError');
    this.finish();
  }
  commit() {}
  /** Something to write with a store of this transaction. */
  failWith(e) {
    this.error = e;
  }
  ask(work, req) {
    if (this.finished) throw fail('The transaction has finished', 'TransactionInactiveError');
    this.pending++;
    tick().then(() => {
      if (!this.error) {
        try {
          req.result = work();
        } catch (e) {
          this.error = e;
        }
      }
      this.pending--;
      if (this.error) return this.finish();
      req.onsuccess && req.onsuccess();
      // (what is asked in the wake of the answer still belongs to the transaction; a tick later it is over)
      tick().then(() => this.pending === 0 && !this.finished && this.finish());
    });
    return req;
  }
  finish() {
    if (this.finished) return;
    this.finished = true;
    if (this.error) {
      this.onerror && this.onerror(this.error);
      this.onabort && this.onabort(this.error);
    } else this.oncomplete && this.oncomplete();
    this.settle();
  }
}

class Store {
  constructor(tx, index, store, name) {
    this.tx = tx;
    this.store = store;
    this.name = name;
    this.ix = index; // { keyPath } when this is an index
  }
  get keyPath() {
    return (this.ix || this.store).keyPath;
  }
  createIndex(name, keyPath) {
    this.store.indexes.set(name, { keyPath });
  }
  index(name) {
    const ix = this.store.indexes.get(name);
    if (!ix) throw fail(`There is no index ${name}`, 'NotFoundError');
    return new Store(this.tx, ix, this.store, this.name);
  }
  // the keys of the rows this store (or index) answers for, in order, with the row each one is of
  entries(query) {
    const out = [];
    for (const [key, row] of this.store.rows) {
      if (this.ix) {
        for (const k of [].concat(row[this.ix.keyPath])) if (inRange(k, query)) out.push([k, key, row]);
      } else if (inRange(key, query)) out.push([key, key, row]);
    }
    return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  req(work) {
    return this.tx.ask(work, new Request());
  }
  put(row) {
    const key = row[this.store.keyPath];
    const name = `${this.tx.conn.db.name}/${this.name}`;
    return this.req(() => {
      const left = this.tx.fake.failing.get(name);
      if (left > 0) {
        this.tx.fake.failing.set(name, left - 1);
        this.tx.failWith(fail('There is not room for this', 'QuotaExceededError'));
        return key;
      }
      this.tx.fake.writes++;
      this.store.rows.set(key, clone(row));
      return key;
    });
  }
  add(row) {
    return this.put(row);
  }
  get(key) {
    return this.req(() => clone(this.store.rows.get(key)));
  }
  getAll(query) {
    return this.req(() => this.entries(query).map(([, , row]) => clone(row)));
  }
  getAllKeys(query) {
    return this.req(() => this.entries(query).map(([, key]) => key));
  }
  getKey(query) {
    return this.req(() => this.entries(query).map(([, key]) => key)[0]);
  }
  delete(query) {
    return this.req(() => {
      for (const [, key] of this.entries(query)) this.store.rows.delete(key);
    });
  }
  clear() {
    return this.req(() => this.store.rows.clear());
  }
  count(query) {
    return this.req(() => this.entries(query).length);
  }
}

/** → the fake, installed as `indexedDB` and `IDBKeyRange`. */
export function fakeIDB() {
  const fake = new FakeIDB();
  globalThis.indexedDB = fake;
  globalThis.IDBKeyRange = RANGES;
  return fake;
}

/** What a database holds, to look at from a test: { store → { key: value } }. */
export function dump(fake, name) {
  const db = fake.dbs.get(name);
  const out = {};
  for (const [s, store] of db.stores) out[s] = Object.fromEntries([...store.rows].map(([k, v]) => [k, clone(v)]));
  return out;
}

/** A localStorage in memory: `writes` counts every setItem, to see whether a second run wrote anything. */
export function fakeStorage(initial = {}) {
  const rows = new Map(Object.entries(initial));
  const storage = {
    writes: 0,
    get length() {
      return rows.size;
    },
    key: (i) => [...rows.keys()][i] ?? null,
    getItem: (k) => (rows.has(k) ? rows.get(k) : null),
    setItem: (k, v) => {
      storage.writes++;
      rows.set(k, String(v));
    },
    removeItem: (k) => rows.delete(k),
    clear: () => rows.clear(),
    rows,
  };
  globalThis.localStorage = storage;
  return storage;
}

/** The same module again, as a page loaded anew would have it. */
export const fresh = (path, n) => import(`${path}?again=${n}`);
