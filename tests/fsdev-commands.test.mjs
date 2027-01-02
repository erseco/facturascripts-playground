import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseCommandLine,
  parseFsdevCommandList,
  resolveFsdevCommand,
} from "../src/shared/fsdev-commands.js";

const FIXED = ["--no-ansi", "--no-interaction"];

describe("parseCommandLine", () => {
  it("splits at spaces and keeps what is quoted or escaped together", () => {
    for (const [line, expected] of [
      ["", []],
      ["  user:list \t --json\n", ["user:list", "--json"]],
      ['user:add "My site"', ["user:add", "My site"]],
      ["user:add 'My \"best\" site'", ["user:add", 'My "best" site']],
      ["user:add My\\ site", ["user:add", "My site"]],
      ['a "b \\"c\\" \\\\ \\n"', ["a", 'b "c" \\ \\n']],
      ["a 'b\\'", ["a", "b\\"]],
      ["a \"\" ''", ["a", "", ""]],
      ["--slug=\"a b\"'c'd", ["--slug=a bcd"]],
      ["a \\", ["a", "\\"]],
    ]) {
      assert.deepEqual(parseCommandLine(line), expected, line);
    }
  });

  it("treats shell syntax as plain text", () => {
    assert.deepEqual(parseCommandLine("a | b; $(c) > d `e` $HOME *"), [
      "a",
      "|",
      "b;",
      "$(c)",
      ">",
      "d",
      "`e`",
      "$HOME",
      "*",
    ]);
  });

  it("rejects quotes that are not closed, and NUL", () => {
    assert.throws(() => parseCommandLine('user:add "My'), /" that is not/);
    assert.throws(() => parseCommandLine("user:add 'My"), /' that is not/);
    assert.throws(() => parseCommandLine("user:list --\0"), /not allowed/);
  });
});

describe("resolveFsdevCommand", () => {
  it("puts the fixed options before what the user typed", () => {
    for (const line of [
      "plugin:list --format=json",
      "fsdev plugin:list --format=json",
      "./vendor/bin/fsdev plugin:list --format=json",
      "php vendor/bin/fsdev plugin:list --format=json",
    ]) {
      assert.deepEqual(resolveFsdevCommand(line), {
        access: "read",
        argv: ["fsdev", "plugin:list", ...FIXED, "--format=json"],
      });
    }
    assert.deepEqual(resolveFsdevCommand("plugin:enable -- -x"), {
      access: "write",
      argv: ["fsdev", "plugin:enable", ...FIXED, "--", "-x"],
    });
  });

  it("lists the commands when there is none", () => {
    for (const line of ["", "fsdev"]) {
      assert.equal(resolveFsdevCommand(line).argv[1], "list");
    }
  });

  it("does not run what is blocked or not listed, and says why", () => {
    for (const [line, reason] of [
      ["db:wipe -c config.php", /^db:wipe would leave the site without tables/],
      ["config:generate --force", /MySQL server/],
      ["plugin:install a.zip", /cannot upload/],
      ["plugins:install", /all the free plugins/],
      ["scaffold Plugins/A", /files of a plugin/],
      // Symfony would complete an abbreviation, past the policy.
      ["db:w -c config.php", /has not been checked/],
      ["constructor", /has not been checked/],
      ["--version", /has not been checked/],
    ]) {
      const { argv, result } = resolveFsdevCommand(line);
      assert.equal(argv, undefined, line);
      assert.equal(result.blocked, true, line);
      assert.equal(result.exitCode, null, line);
      assert.match(result.stderr, reason, line);
    }
  });

  it("reports quotes that are not closed as an error of the user", () => {
    const { result } = resolveFsdevCommand('plugin:enable "x');
    assert.equal(result.blocked, undefined);
    assert.match(result.stderr, /not closed/);
  });
});

describe("parseFsdevCommandList", () => {
  it("marks the commands of fsdev, those that run first", () => {
    const commands = [
      { name: "_complete", description: "" },
      { name: "completion", description: "" },
      { name: "db:wipe", description: "Borra" },
      { name: "cache:clear", description: "Limpia", usage: [] },
      { name: "about", description: "Info" },
      { name: "new:command", description: "New" },
    ];
    assert.deepEqual(parseFsdevCommandList(JSON.stringify({ commands })), [
      { name: "about", description: "Info", access: "read" },
      { name: "cache:clear", description: "Limpia", access: "write" },
      { name: "db:wipe", description: "Borra", access: "blocked" },
      { name: "new:command", description: "New", access: "blocked" },
    ]);
  });

  it("gives no suggestions when fsdev does not answer with JSON", () => {
    assert.deepEqual(parseFsdevCommandList("Fatal error"), []);
  });
});
