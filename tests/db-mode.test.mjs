import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MYSQLI_SHIM_PATH } from "../src/runtime/bootstrap-paths.js";
import { buildPhpPrepend } from "../src/runtime/php-prepend.js";
import {
  dbPathForMode,
  MYSQL_DB_PATH,
  resolveDbMode,
  SQLITE_DB_PATH,
} from "../src/shared/db-mode.js";
import { blueprintSourceKey, resolveRemoteUrl } from "../src/shared/paths.js";

describe("database mode", () => {
  it("only selects MySQL when asked for it", () => {
    assert.equal(resolveDbMode("mysql"), "mysql");
    assert.equal(resolveDbMode(" MySQL "), "mysql");
    for (const value of [null, undefined, "", "sqlite", "mysqll"]) {
      assert.equal(resolveDbMode(value), null);
      assert.equal(dbPathForMode(value), SQLITE_DB_PATH);
    }
    assert.equal(dbPathForMode("mysql"), MYSQL_DB_PATH);
    // fs-persistence recognises the rollback journal by this suffix.
    assert.match(MYSQL_DB_PATH, /\.sqlite$/u);
  });

  it("is part of the source key, which the default mode leaves as it was", () => {
    const url = "https://x/?blueprint-url=https://h/a.json";
    assert.equal(blueprintSourceKey("https://x/?db=mysql"), "default|db:mysql");
    assert.equal(
      blueprintSourceKey(`${url}&db=mysql`),
      `${blueprintSourceKey(url)}|db:mysql`,
    );
    assert.equal(blueprintSourceKey("https://x/?db=sqlite"), "default");
  });

  it("travels to the runtime host only when it is not the default", () => {
    globalThis.window = { location: { href: "https://x/app/" } };
    try {
      const db = (mode) =>
        resolveRemoteUrl("s", "php83", "/", "", null, mode).searchParams.get(
          "db",
        );
      assert.equal(db("mysql"), "mysql");
      assert.equal(db(null), null);
    } finally {
      delete globalThis.window;
    }
  });

  it("loads the mysqli class from the prepend file in MySQL mode only", () => {
    const mysql = buildPhpPrepend("mysql");
    assert.ok(mysql.startsWith(`<?php\nrequire_once '${MYSQLI_SHIM_PATH}';\n`));
    assert.ok(mysql.includes(`touch('${MYSQL_DB_PATH}')`));
    const sqlite = buildPhpPrepend();
    assert.ok(!sqlite.includes("mysql"));
    assert.ok(sqlite.includes(`touch('${SQLITE_DB_PATH}')`));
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
