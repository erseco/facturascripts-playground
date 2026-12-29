import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

  const fetchShim = (target, env) =>
    execFileSync(
      "sh",
      [
        fileURLToPath(
          new URL("../scripts/fetch-mysql-shim.sh", import.meta.url),
        ),
        target,
      ],
      { env: { ...process.env, ...env }, stdio: "pipe" },
    );

  it("only takes a full commit id in MYSQL_SHIM_REF", () => {
    for (const ref of ["main", "v0.1.1", "17a2158", `${"a".repeat(40)}0`]) {
      assert.throws(
        () => fetchShim("unused", { MYSQL_SHIM_DIR: "", MYSQL_SHIM_REF: ref }),
        /must be a full commit id/u,
      );
    }
  });

  const ref = "a".repeat(40);
  function installArchive(t, name, commit = ref) {
    const dir = mkdtempSync(join(tmpdir(), "fs-archive-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // Keep the script's repository-relative download cache inside the fixture.
    mkdirSync(join(dir, "scripts"));
    const script = join(dir, "scripts/fetch-mysql-shim.sh");
    copyFileSync(
      new URL("../scripts/fetch-mysql-shim.sh", import.meta.url),
      script,
    );
    writeFileSync(
      join(dir, "curl"),
      '#!/bin/sh\nset -eu\nwhile [ "$1" != "--output" ]; do shift; done\ncp archive.tar.gz "$2"\n',
      { mode: 0o755 },
    );
    const root = `${name}-${commit}`;
    mkdirSync(join(dir, root, "bin"), { recursive: true });
    writeFileSync(join(dir, root, "autoload.php"), "<?php");
    writeFileSync(
      join(dir, root, "bin/build-dist.sh"),
      'mkdir -p "$1" && echo "<?php" > "$1/autoload.php"',
    );
    execFileSync("tar", ["-czf", "archive.tar.gz", root], { cwd: dir });
    const result = spawnSync("sh", [script, "out"], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        MYSQL_SHIM_DIR: "",
        MYSQL_SHIM_REF: ref,
        PATH: `${dir}:${process.env.PATH}`,
      },
    });
    return { dir, result };
  }

  for (const name of ["mysql-shim", "mysql-sqlite-bridge"]) {
    it(`installs the requested commit from a ${name} archive`, (t) => {
      const { result, dir } = installArchive(t, name);
      assert.equal(result.status, 0, result.stderr);
      const metadata = JSON.parse(
        readFileSync(join(dir, "out/SOURCE.json"), "utf8"),
      );
      assert.equal(metadata.ref, ref);
      assert.equal(metadata.repository, "erseco/mysql-shim");
      assert.ok(
        existsSync(
          join(dir, ".cache/mysql-shim", `mysql-shim-${ref}`, "autoload.php"),
        ),
      );
    });
  }

  it("rejects a library archive for a different commit", (t) => {
    const { result, dir } = installArchive(
      t,
      "mysql-sqlite-bridge",
      "b".repeat(40),
    );
    assert.equal(result.status, 1);
    assert.equal(existsSync(join(dir, "out")), false);
  });

  it("writes which library it has installed", () => {
    const dir = mkdtempSync(join(tmpdir(), "fs-shim-"));
    try {
      mkdirSync(join(dir, "bin"));
      writeFileSync(
        join(dir, "bin/build-dist.sh"),
        `mkdir -p "$1/src"
        printf a > "$1/src/Engine.php"
        printf b > "$1/autoload.php"
        printf c > "$1/README.txt"`,
      );
      const target = join(dir, "out");
      fetchShim(target, { MYSQL_SHIM_DIR: dir, MYSQL_SHIM_REF: "" });
      // Computed apart from the script. Only the PHP files count.
      const sha256 = (text) => createHash("sha256").update(text).digest("hex");
      assert.deepEqual(
        JSON.parse(readFileSync(join(target, "SOURCE.json"), "utf8")),
        {
          repository: "erseco/mysql-shim",
          ref: "local",
          sha256: sha256(
            `${sha256("b")}  ./autoload.php\n${sha256("a")}  ./src/Engine.php\n`,
          ),
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to build from a MYSQL_SHIM_DIR that is not the library", () => {
    const dir = mkdtempSync(join(tmpdir(), "fs-shim-"));
    try {
      assert.throws(
        () => fetchShim(join(dir, "out"), { MYSQL_SHIM_DIR: dir }),
        /is not a mysql-shim checkout/u,
      );
      assert.ok(!existsSync(join(dir, "out")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
