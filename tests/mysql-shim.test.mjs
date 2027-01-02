import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
    assert.ok(prepend.includes("mysqli::$options['mysql_collations'] = true;"));
    assert.ok(prepend.includes(`touch('${PLAYGROUND_DB_PATH}')`));
    // fs-persistence recognises the rollback journal by this suffix.
    assert.match(PLAYGROUND_DB_PATH, /\.sqlite$/u);
  });

  it("treats old ?db=mysql links as the same site", () => {
    assert.equal(blueprintSourceKey("https://x/?db=mysql"), "default");
  });
});
