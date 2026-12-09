import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { loadPlaygroundConfig } from "../src/shared/config.js";

const originalFetch = globalThis.fetch;

describe("loadPlaygroundConfig", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("retries after a failed load instead of caching the rejection", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("", { status: 503 });
      }
      return Response.json({ runtimes: [] });
    };

    await assert.rejects(loadPlaygroundConfig(), /503/u);
    assert.deepStrictEqual(await loadPlaygroundConfig(), { runtimes: [] });
    assert.deepStrictEqual(await loadPlaygroundConfig(), { runtimes: [] });
    assert.strictEqual(calls, 2);
  });

  it("fetches playground.config.json from the project root without caching", async () => {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      return Response.json({ runtimes: [] });
    };
    // A fresh module instance: the shared module memoizes its first load.
    const { loadPlaygroundConfig: freshLoad } = await import(
      `../src/shared/config.js?fresh=${Date.now()}`
    );
    await freshLoad();
    assert.match(calls[0].url, /\/playground\.config\.json$/u);
    assert.deepStrictEqual(calls[0].options, { cache: "no-store" });
  });
});
