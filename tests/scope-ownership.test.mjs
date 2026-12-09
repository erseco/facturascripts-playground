import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acquireScopeOwnership } from "../src/shared/scope-ownership.js";

describe("scope ownership", () => {
  it("holds the exclusive lock until the owner releases it", async () => {
    let held;
    const release = await acquireScopeOwnership("tab", {
      request(name, options, callback) {
        assert.equal(name, "facturascripts-playground-owner:tab");
        assert.deepEqual(options, { ifAvailable: true });
        held = callback({ name });
        return held;
      },
    });
    let finished = false;
    held.then(() => {
      finished = true;
    });
    await Promise.resolve();
    assert.equal(finished, false);
    release();
    await held;
    assert.equal(finished, true);
  });

  it("rejects a second owner instead of queueing or stealing ownership", async () => {
    await assert.rejects(
      acquireScopeOwnership("tab", {
        request: (_name, _options, callback) => callback(null),
      }),
      /already open/,
    );
  });

  it("fails closed when locks are unavailable or denied", async () => {
    await assert.rejects(acquireScopeOwnership("tab", null), /Web Locks/);
    // No explicit locks argument and no navigator at all: the default must not
    // throw synchronously while reading navigator.locks.
    const originalNavigator = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator",
    );
    Object.defineProperty(globalThis, "navigator", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      await assert.rejects(acquireScopeOwnership("tab"), /Web Locks/);
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, "navigator", originalNavigator);
      } else {
        delete globalThis.navigator;
      }
    }
    await assert.rejects(
      acquireScopeOwnership("tab", {
        request: async () => {
          throw new Error("Storage access denied");
        },
      }),
      /Storage access denied/,
    );
  });
});

it("isolates shell messages by runtime generation", async () => {
  const { createShellChannel } = await import("../src/shared/protocol.js");
  assert.notEqual(
    createShellChannel("same", "first"),
    createShellChannel("same", "second"),
  );
  assert.notEqual(
    createShellChannel("first", "same"),
    createShellChannel("second", "same"),
  );
});
