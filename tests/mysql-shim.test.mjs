import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MYSQLI_SHIM_PATH,
  PLAYGROUND_DB_PATH,
} from "../src/runtime/bootstrap-paths.js";
import { buildPhpPrepend } from "../src/runtime/php-prepend.js";
import { blueprintSourceKey } from "../src/shared/paths.js";

describe("database", () => {
  it("loads the mysqli class before every request", () => {
    const prepend = buildPhpPrepend();
    assert.ok(
      prepend.startsWith(`<?php\nrequire_once '${MYSQLI_SHIM_PATH}';\n`),
    );
    assert.ok(prepend.includes(`touch('${PLAYGROUND_DB_PATH}')`));
    // fs-persistence recognises the rollback journal by this suffix.
    assert.match(PLAYGROUND_DB_PATH, /\.sqlite$/u);
  });

  it("treats old ?db=mysql links as the same site", () => {
    assert.equal(blueprintSourceKey("https://x/?db=mysql"), "default");
  });

  const noPhp = spawnSync("php", ["-v"]).status !== 0 && "php is not installed";
  it("runs long scripts in batches that behave like one statement", {
    skip: noPhp,
  }, () => {
    const path = (file) => fileURLToPath(new URL(file, import.meta.url));
    const library = mkdtempSync(join(tmpdir(), "mysql-shim-"));
    try {
      execFileSync("sh", [path("../scripts/fetch-mysql-shim.sh"), library]);
      // Xdebug, which CI has, stops the library's parser: it nests too deep.
      const args = ["-d", "xdebug.mode=off"];
      args.push(path("./verify-mysqli-batches.php"), library);
      assert.equal(execFileSync("php", args, { encoding: "utf8" }), "ok");
    } finally {
      rmSync(library, { recursive: true, force: true });
    }
  });

  it("refuses to build from a MYSQL_SHIM_DIR that is not the library", () => {
    const dir = mkdtempSync(join(tmpdir(), "fs-shim-"));
    try {
      const script = fileURLToPath(
        new URL("../scripts/fetch-mysql-shim.sh", import.meta.url),
      );
      assert.throws(
        () =>
          execFileSync("sh", [script, join(dir, "out")], {
            env: { ...process.env, MYSQL_SHIM_DIR: dir },
            stdio: "pipe",
          }),
        /is not a mysql-shim checkout/u,
      );
      assert.ok(!existsSync(join(dir, "out")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
