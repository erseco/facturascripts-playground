import assert from "node:assert/strict";
import { test } from "node:test";

import {
  collapseAndHydrate,
  createJournalFlusher,
  dropLegacyOpcacheJournals,
  flushPendingOps,
  operationTouchesPathPrefix,
} from "../src/runtime/fs-persistence.js";

// Restarting the runtime right after flushNow() resolves tears the worker down.
// If a debounced flush had already drained pendingOps and was still inside its
// IndexedDB transaction, flushNow() saw nothing pending and resolved at once, so
// the restart aborted that transaction and the batch was lost.
test("flushNow waits for a debounced flush that is still committing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let writeStarted;
  const started = new Promise((resolve) => {
    writeStarted = resolve;
  });
  let commit;
  const persisted = [];
  const db = {
    transaction(_store, mode) {
      const tx = {
        objectStore: () => ({
          add: (op) => {
            persisted.push(op);
            return { result: op };
          },
        }),
      };
      if (mode === "readwrite") {
        commit = () => tx.oncomplete();
        writeStarted();
      }
      return tx;
    },
  };
  const pendingOps = [
    { operation: "WRITE", path: "/persist/state.json", nodeType: "file" },
  ];
  const flusher = createJournalFlusher(
    { readFileAsBuffer: () => new Uint8Array([1]) },
    db,
    pendingOps,
  );

  flusher.scheduleFlush();
  t.mock.timers.tick(1500);
  await started;
  assert.equal(pendingOps.length, 0, "the debounced flush drained the ops");

  let settled = false;
  const flushed = flusher.flushNow().then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "flushNow resolved before the commit");

  commit();
  await flushed;
  assert.equal(persisted.length, 1);
});

// The cross-session OPcache store was retired (restored bytecode never passed
// timestamp validation). Boot must delete what older sessions left — the two
// known names even without indexedDB.databases(), every legacy name with it —
// and never touch the fs journal.
test("dropLegacyOpcacheJournals deletes only retired facturascripts-opcache stores", async () => {
  const deleted = [];
  const withEnumeration = {
    deleteDatabase: (name) => deleted.push(name),
    databases: async () => [
      { name: "facturascripts-opcache:8.3:stable-sha" },
      { name: "facturascripts-opcache:8.2:old-sha" },
      { name: "facturascripts-opcache:8.3" },
      { name: "facturascripts-fs-journal:scope-1" },
      { name: "facturascripts-opcache" },
    ],
  };
  const requested = await dropLegacyOpcacheJournals(
    "8.3",
    "stable-sha",
    withEnumeration,
  );
  assert.deepEqual(requested.sort(), [
    "facturascripts-opcache:8.2:old-sha",
    "facturascripts-opcache:8.3",
    "facturascripts-opcache:8.3:stable-sha",
  ]);
  assert.deepEqual(deleted.sort(), requested.sort());

  const deletedWithout = [];
  const withoutEnumeration = {
    deleteDatabase: (name) => deletedWithout.push(name),
  };
  assert.deepEqual(
    await dropLegacyOpcacheJournals("8.3", "stable-sha", withoutEnumeration),
    ["facturascripts-opcache:8.3", "facturascripts-opcache:8.3:stable-sha"],
  );
  assert.deepEqual(deletedWithout, [
    "facturascripts-opcache:8.3",
    "facturascripts-opcache:8.3:stable-sha",
  ]);

  assert.deepEqual(
    await dropLegacyOpcacheJournals("8.3", "stable-sha", undefined),
    [],
  );
});

// Regression guard for the journal-flush OOM: a heavy install rewrites the same
// (multi-MB) SQLite DB hundreds of times within one debounce window. Hydrating
// the raw, un-collapsed op list read every write's content into memory at once →
// `RangeError: Array buffer allocation failed`. collapseAndHydrate must normalize
// FIRST (collapsing same-path writes) so each changed file is read exactly once.
test("collapseAndHydrate reads each changed file once, not once per write", async () => {
  const path = "/persist/data.sq3";
  const ops = Array.from({ length: 500 }, () => ({
    operation: "WRITE",
    path,
    nodeType: "file",
  }));

  const reads = new Map();
  const fakePhp = {
    readFileAsBuffer(p) {
      reads.set(p, (reads.get(p) || 0) + 1);
      return new Uint8Array(8);
    },
  };

  const hydrated = await collapseAndHydrate(fakePhp, ops);

  // 500 writes to one path collapse to a single WRITE op...
  const writes = hydrated.filter(
    (op) => op.operation === "WRITE" && op.path === path,
  );
  assert.equal(writes.length, 1);
  // ...and the file is read exactly once (the OOM guard), not 500 times.
  assert.equal(reads.get(path), 1);
});

test("flushPendingOps flushes only matching path-prefix ops", async () => {
  const dataRoot = "/persist/mutable";
  const dataPath = `${dataRoot}/config/state.json`;
  const dbOp = {
    operation: "WRITE",
    path: "/internal/shared/opcache/script.bin",
    nodeType: "file",
  };
  const pendingOps = [
    dbOp,
    { operation: "WRITE", path: dataPath, nodeType: "file" },
    { operation: "WRITE", path: dataPath, nodeType: "file" },
  ];
  let reads = 0;
  let persisted = [];

  const result = await flushPendingOps({
    rawPhp: {
      readFileAsBuffer(path) {
        assert.equal(path, dataPath);
        reads++;
        return new Uint8Array([1, 2, 3]);
      },
    },
    pendingOps,
    loadPersistedOps: async () => [],
    replacePersistedOps: async (ops) => {
      persisted = ops;
    },
    shouldFlush: (op) => operationTouchesPathPrefix(op, dataRoot),
    maxBytes: 1024,
    getFileSize: () => 3,
  });

  assert.equal(result.ok, true);
  assert.equal(result.flushedOps, 1);
  assert.equal(result.hydratedBytes, 3);
  assert.equal(reads, 1);
  assert.deepEqual(pendingOps, [dbOp]);
  assert.equal(persisted.length, 1);
  assert.deepEqual([...persisted[0].data], [1, 2, 3]);
});

test("flushPendingOps rejects an oversized checkpoint before hydrating", async () => {
  const fileOp = {
    operation: "WRITE",
    path: "/persist/mutable/config/large.json",
    nodeType: "file",
  };
  const pendingOps = [fileOp];
  let reads = 0;
  let writes = 0;

  const result = await flushPendingOps({
    rawPhp: {
      readFileAsBuffer() {
        reads++;
        return new Uint8Array(32);
      },
    },
    pendingOps,
    loadPersistedOps: async () => [],
    replacePersistedOps: async () => {
      writes++;
    },
    maxBytes: 8,
    getFileSize: () => 32,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "size-limit");
  assert.equal(result.estimatedBytes, 32);
  assert.equal(reads, 0);
  assert.equal(writes, 0);
  assert.deepEqual(pendingOps, [fileOp]);
});

// The limit is inclusive: a checkpoint that fits exactly must be persisted.
test("flushPendingOps accepts a checkpoint exactly at the byte limit", async () => {
  const fileOp = {
    operation: "WRITE",
    path: "/persist/mutable/config/exact.json",
    nodeType: "file",
  };
  let persisted = null;
  const result = await flushPendingOps({
    rawPhp: {
      readFileAsBuffer: () => new Uint8Array(8),
    },
    pendingOps: [fileOp],
    loadPersistedOps: async () => [],
    replacePersistedOps: async (ops) => {
      persisted = ops;
    },
    maxBytes: 8,
    getFileSize: () => 8,
  });

  assert.equal(result.ok, true);
  assert.equal(result.estimatedBytes, 8);
  assert.equal(result.flushedOps, 1);
  assert.equal(persisted.length, 1);
});

test("flushPendingOps restores selected ops if persistence fails", async () => {
  const fileOp = {
    operation: "WRITE",
    path: "/persist/mutable/config/state.json",
    nodeType: "file",
  };
  const pendingOps = [fileOp];

  const result = await flushPendingOps({
    rawPhp: {
      readFileAsBuffer: () => new Uint8Array([1]),
    },
    pendingOps,
    loadPersistedOps: async () => [],
    replacePersistedOps: async () => {
      throw new Error("IndexedDB unavailable");
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "flush-failed");
  assert.deepEqual(pendingOps, [fileOp]);
});

test("operationTouchesPathPrefix matches renames touching the prefix", () => {
  const root = "/persist/mutable";

  assert.equal(
    operationTouchesPathPrefix(
      {
        operation: "RENAME",
        path: "/tmp/upload",
        toPath: `${root}/config/new.json`,
        nodeType: "file",
      },
      root,
    ),
    true,
  );
  assert.equal(
    operationTouchesPathPrefix(
      {
        operation: "RENAME",
        path: `${root}/config/old.json`,
        toPath: "/tmp/removed",
        nodeType: "file",
      },
      root,
    ),
    true,
  );
});

test("a saved file that cannot be read keeps its record", async () => {
  const pendingOps = [
    {
      operation: "RENAME",
      path: "/persist/a",
      toPath: "/persist/b",
      nodeType: "file",
    },
  ];
  const flush = (exists) =>
    flushPendingOps({
      rawPhp: {
        readFileAsBuffer() {
          throw new RangeError("Array buffer allocation failed");
        },
        fileExists: () => exists,
      },
      pendingOps,
      loadPersistedOps: async () => [
        { operation: "WRITE", path: "/persist/a", nodeType: "file" },
      ],
      replacePersistedOps: async () => {
        assert.equal(exists, false, "the good record was replaced");
      },
    });

  const failed = await flush(true);
  assert.equal(failed.reason, "flush-failed");
  assert.match(failed.error.message, /Could not read \/persist\/b/u);
  assert.equal(pendingOps.length, 1);

  // A file that is not there any more must not stop every later flush.
  assert.equal((await flush(false)).ok, true);
  assert.equal(pendingOps.length, 0);
});
