import assert from "node:assert/strict";
import { it } from "node:test";
import { buildFsdevScript } from "../src/runtime/fsdev-script.js";

it("passes the arguments as data that PHP does not interpret", () => {
  // In a PHP string with double quotes, the first two would be evaluated.
  const argv = ["fsdev", "a$HOME", "{${print(1)}}", "it's", "back\\slash", "ñ"];
  const script = buildFsdevScript(argv);
  // The only PHP escapes between single quotes are \\ and \'.
  const [, literal] = script.match(
    /\$argv = json_decode\('((?:[^'\\]|\\[\\'])*)', true\);/,
  );
  assert.deepEqual(JSON.parse(literal.replace(/\\([\\'])/g, "$1")), argv);
});

it("exits with the code of the command", () => {
  assert.match(buildFsdevScript(["fsdev"]), /\nexit\(.*->run\(/);
});
