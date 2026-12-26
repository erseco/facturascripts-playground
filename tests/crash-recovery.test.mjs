import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FS_MYFILES_PATH,
  FS_ROOT,
  PLAYGROUND_CONFIG_PATH,
  PLAYGROUND_DB_PATH,
  PLAYGROUND_PREPEND_PATH,
} from "../src/runtime/bootstrap-paths.js";
import {
  bootAfterUnreplayedCrash,
  createSnapshotManager,
  requestPathname,
} from "../src/runtime/crash-recovery.js";

function createMessages() {
  const messages = [];
  return {
    messages,
    postShell: (message) => messages.push(message),
  };
}

test("runtime paths keep the readonly core and mutable state separate", () => {
  assert.equal(FS_ROOT, "/www/facturascripts");
  assert.equal(FS_MYFILES_PATH, "/www/facturascripts/MyFiles");
  assert.equal(
    PLAYGROUND_DB_PATH,
    "/persist/mutable/db/facturascripts.mysql.sqlite",
  );
  assert.equal(
    PLAYGROUND_CONFIG_PATH,
    "/persist/mutable/config/playground-state.json",
  );
  assert.equal(
    PLAYGROUND_PREPEND_PATH,
    "/internal/shared/auto_prepend_file.php",
  );
});

// The 16 MiB default bound must not be accidentally reduced to a few bytes:
// a normal mutable-state checkpoint (a couple of KB) has to fit.
test("snapshot manager uses the 16 MiB default checkpoint bound", async () => {
  const { postShell } = createMessages();
  const snapshot = createSnapshotManager({ postShell });
  const configPath = "/persist/mutable/config/state.json";
  const result = await snapshot.hydrate({
    _php: {
      fileExists: (path) => path === "/persist/mutable",
      isDir: (path) => path === "/persist/mutable",
      listFiles: (path) => (path === "/persist/mutable" ? [configPath] : []),
      readFileAsBuffer(path) {
        if (path === PLAYGROUND_DB_PATH) return new Uint8Array([1]);
        if (path === configPath) return new Uint8Array(2048);
        throw new Error(`unexpected read: ${path}`);
      },
    },
  });
  assert.equal(result.captured, true);
  assert.equal(result.persistMode, "fallback");
});

// The bounded collector accepts a checkpoint exactly at the limit.
test("snapshot manager accepts a checkpoint exactly at the byte limit", async () => {
  const { postShell } = createMessages();
  const snapshot = createSnapshotManager({
    postShell,
    maxCrashCheckpointBytes: 3,
  });
  const a = "/persist/mutable/a";
  const b = "/persist/mutable/b";
  const result = await snapshot.hydrate({
    _php: {
      fileExists: (path) => path === "/persist/mutable",
      isDir: (path) => path === "/persist/mutable",
      listFiles: (path) => (path === "/persist/mutable" ? [a, b] : []),
      readFileAsBuffer(path) {
        if (path === PLAYGROUND_DB_PATH) return new Uint8Array([9]);
        if (path === a) return new Uint8Array([1]);
        if (path === b) return new Uint8Array([2, 3]);
        throw new Error(`unexpected read: ${path}`);
      },
    },
  });
  assert.equal(result.captured, true);
  assert.equal(result.persistMode, "fallback");
});

test("snapshot manager flushes pending mutable-state ops before reading the DB", async () => {
  const { messages, postShell } = createMessages();
  const flushCalls = [];
  let dbReads = 0;
  const snapshot = createSnapshotManager({
    postShell,
    maxCrashCheckpointBytes: 4096,
  });

  const result = await snapshot.hydrate(
    {
      _php: {
        fileExists(path) {
          return path !== FS_MYFILES_PATH;
        },
        isDir(path) {
          return path !== PLAYGROUND_DB_PATH;
        },
        readFileAsBuffer(path) {
          assert.equal(path, PLAYGROUND_DB_PATH);
          dbReads++;
          return new Uint8Array([1, 2, 3]);
        },
      },
      async flushPersistence(options) {
        flushCalls.push(options);
        return {
          enabled: true,
          ok: true,
          flushedOps: 2,
          hydratedBytes: 1024,
          estimatedBytes: 1024,
        };
      },
    },
    PLAYGROUND_DB_PATH,
  );

  assert.deepEqual(result, {
    captured: true,
    persistMode: "journal",
    myFilesMode: "fallback",
  });
  assert.equal(dbReads, 1);
  assert.deepEqual(flushCalls, [
    { pathPrefix: "/persist/mutable", maxBytes: 4096 },
  ]);
  assert.equal(snapshot.hasPendingRestore, true);
  assert.ok(
    messages.some((message) =>
      message.detail?.includes("checkpointed 2 pending mutable ops"),
    ),
  );
});

test("snapshot manager does not capture a newer DB when the mutable checkpoint fails", async () => {
  const { postShell } = createMessages();
  let dbReads = 0;
  const snapshot = createSnapshotManager({
    postShell,
    maxCrashCheckpointBytes: 4096,
  });

  const result = await snapshot.hydrate(
    {
      _php: {
        readFileAsBuffer() {
          dbReads++;
          return new Uint8Array([1]);
        },
      },
      async flushPersistence() {
        return {
          enabled: true,
          ok: false,
          reason: "size-limit",
          estimatedBytes: 8192,
        };
      },
    },
    PLAYGROUND_DB_PATH,
  );

  assert.equal(result.captured, false);
  assert.equal(result.reason, "size-limit");
  assert.equal(dbReads, 0);
  assert.equal(snapshot.hasPendingRestore, false);
});

test("snapshot manager restores a bounded MyFiles fallback when persistence is unavailable", async () => {
  const { postShell } = createMessages();
  const uploadPath = `${FS_MYFILES_PATH}/Docs/manual.pdf`;
  const snapshot = createSnapshotManager({
    postShell,
    maxCrashCheckpointBytes: 1024,
  });

  const result = await snapshot.hydrate(
    {
      _php: {
        fileExists(path) {
          return path === FS_MYFILES_PATH;
        },
        isDir(path) {
          return path === FS_MYFILES_PATH || path === `${FS_MYFILES_PATH}/Docs`;
        },
        listFiles(path) {
          if (path === FS_MYFILES_PATH) return [`${FS_MYFILES_PATH}/Docs`];
          if (path === `${FS_MYFILES_PATH}/Docs`) return [uploadPath];
          return [];
        },
        readFileAsBuffer(path) {
          if (path === PLAYGROUND_DB_PATH) return new Uint8Array([9, 8]);
          if (path === uploadPath) return new Uint8Array([7, 6, 5]);
          throw new Error(`unexpected read: ${path}`);
        },
      },
      async flushPersistence() {
        return { enabled: false, ok: true };
      },
    },
    PLAYGROUND_DB_PATH,
  );

  assert.deepEqual(result, {
    captured: true,
    persistMode: "fallback",
    myFilesMode: "fallback",
  });

  const writes = new Map();
  const restoreResult = await snapshot.restore({
    _php: {
      mkdirTree() {},
      writeFile(path, data) {
        writes.set(path, [...data]);
      },
    },
  });

  assert.equal(restoreResult.restored, true);
  assert.deepEqual(writes.get(PLAYGROUND_DB_PATH), [9, 8]);
  assert.deepEqual(writes.get(uploadPath), [7, 6, 5]);
  assert.equal(snapshot.hasPendingRestore, false);
});

test("snapshot manager abandons the live snapshot when MyFiles exceeds the bounded fallback limit", async () => {
  const { postShell } = createMessages();
  const uploadPath = `${FS_MYFILES_PATH}/large.bin`;
  let dbReads = 0;
  const snapshot = createSnapshotManager({
    postShell,
    maxCrashCheckpointBytes: 3,
  });

  const result = await snapshot.hydrate(
    {
      _php: {
        fileExists(path) {
          return path === FS_MYFILES_PATH;
        },
        isDir(path) {
          return path === FS_MYFILES_PATH;
        },
        listFiles() {
          return [uploadPath];
        },
        readFileAsBuffer(path) {
          if (path === PLAYGROUND_DB_PATH) {
            dbReads++;
            return new Uint8Array([1]);
          }
          return new Uint8Array([1, 2, 3, 4]);
        },
      },
      async flushPersistence() {
        return {
          enabled: true,
          ok: true,
          flushedOps: 0,
          hydratedBytes: 0,
          estimatedBytes: 0,
        };
      },
    },
    PLAYGROUND_DB_PATH,
  );

  assert.equal(result.captured, false);
  assert.equal(result.reason, "size-limit");
  assert.equal(dbReads, 0);
  assert.equal(snapshot.hasPendingRestore, false);
});

test("boots a replacement runtime after an unreplayed crash, never resending the request", async () => {
  const cases = [
    // [didReset, isRetry, canReplay, shouldBoot]
    [true, false, false, true], // POST crashed: 503 + boot so the shell unlocks
    [true, false, true, false], // GET is replayed by the normal retry path
    [true, true, false, false], // already a retry: manual reload required
    [false, false, false, false], // restart limit reached: do not boot
  ];
  for (const [didReset, isRetry, canReplay, shouldBoot] of cases) {
    let boots = 0;
    const attempted = await bootAfterUnreplayedCrash({
      didReset,
      isRetry,
      canReplay,
      boot: async () => {
        boots += 1;
      },
      onError: assert.fail,
    });
    assert.equal(attempted, shouldBoot);
    assert.equal(boots, shouldBoot ? 1 : 0);
  }

  // A failed boot is reported, not thrown back into the bridge listener.
  const errors = [];
  await bootAfterUnreplayedCrash({
    didReset: true,
    isRetry: false,
    canReplay: false,
    boot: async () => {
      throw new Error("bootstrap failed");
    },
    onError: (error) => errors.push(error.message),
  });
  assert.deepEqual(errors, ["bootstrap failed"]);
});

// "PHP.run() failed with exit code 255" with empty stdout and stderr gave no
// clue which page failed; the path now travels with it (no query string,
// which can carry session tokens).
test("requestPathname returns only the path, without query or fragment", () => {
  assert.equal(
    requestPathname({ url: "http://localhost/admin/index.php?id=3&token=s#a" }),
    "/admin/index.php",
  );
});

test("requestPathname falls back to / for a missing or unparsable URL", () => {
  assert.equal(requestPathname(undefined), "/");
  assert.equal(requestPathname({ url: "http://[" }), "/");
});
