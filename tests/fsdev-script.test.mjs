import assert from "node:assert/strict";
import { it } from "node:test";
import {
  buildAfterPluginsScript,
  buildFsdevScript,
} from "../src/runtime/fsdev-script.js";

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

it("clears the cache after a change of plugins, and deploys after many", () => {
  for (const name of ["plugin:list", "cache:clear", "plugins:install"]) {
    assert.equal(buildAfterPluginsScript(name), null);
  }
  const one = buildAfterPluginsScript("plugin:enable");
  assert.match(one, /Cache::clear\(\)/);
  assert.doesNotMatch(one, /deploy/);
  assert.match(
    buildAfterPluginsScript("plugins:disable"),
    /Plugins::deploy\(true, true\);[\s\S]*Cache::clear\(\)/,
  );
});

it("exits with the code of the command", () => {
  assert.match(buildFsdevScript(["fsdev"]), /\nexit\(.*->run\(/);
});
