/**
 * What the console may do with each fsdev command. fsdev itself lists its
 * commands for the suggestions, and this policy decides which ones run: the PHP
 * worker enforces it. See docs/console.md.
 */

// They only read, so the page of the site is not reloaded after them.
const READ_COMMANDS = new Set(["about", "help", "list", "plugin:list"]);

const WRITE_COMMANDS = new Set([
  "app:reconstruir",
  "cache:clear",
  "plugin:disable",
  "plugin:enable",
  "plugins:disable",
  "plugins:enable",
]);

const BLOCKED_COMMANDS = new Map([
  [
    "config:generate",
    "writes the settings of a MySQL server, and the Playground does not have one.",
  ],
  [
    "db:wipe",
    "would leave the site without tables. To start over, use Reset Playground in the side panel.",
  ],
  [
    "plugin:install",
    "needs a ZIP on the server, and the console cannot upload one. Use the Plugins page of the site or a blueprint.",
  ],
  [
    "plugins:install",
    "downloads all the free plugins, too many for the browser. Use the Plugins page of the site or a blueprint.",
  ],
  [
    "scaffold",
    "works with the files of a plugin, and the console cannot edit them.",
  ],
]);
const UNLISTED =
  "is not a command of fsdev, or has not been checked in the Playground. Type list to see all of them.";

// After the name of the command, so that they stay options if the user types
// "--".
const FIXED_OPTIONS = ["--no-ansi", "--no-interaction"];

/**
 * Turn a typed line into a command to run or an answer that needs no PHP:
 * `{ access, argv }` or `{ result: { stderr, exitCode: null, blocked } }`.
 */
export function resolveFsdevCommand(line) {
  let args;
  try {
    args = parseCommandLine(line);
  } catch (error) {
    return { result: { stderr: error.message, exitCode: null } };
  }
  // As in a terminal: fsdev, ./vendor/bin/fsdev or php vendor/bin/fsdev.
  if (args[0] === "php") {
    args.shift();
  }
  if (args[0]?.split("/").at(-1) === "fsdev") {
    args.shift();
  }

  const [name = "list", ...rest] = args;
  const access = getFsdevCommandAccess(name);
  if (access === "blocked") {
    return {
      result: {
        stderr: `${name} ${BLOCKED_COMMANDS.get(name) || UNLISTED}`,
        exitCode: null,
        blocked: true,
      },
    };
  }
  return { access, argv: ["fsdev", name, ...FIXED_OPTIONS, ...rest] };
}

/** The commands in the answer of `fsdev list --format=json`, for the shell. */
export function parseFsdevCommandList(json) {
  let commands;
  try {
    ({ commands } = JSON.parse(json));
  } catch {
    // Without suggestions the console still works.
    return [];
  }
  const order = { read: 0, write: 1, blocked: 2 };
  return commands
    .filter(({ name }) => !/^(?:_|completion$)/u.test(name))
    .map(({ name, description }) => ({
      name,
      description,
      access: getFsdevCommandAccess(name),
    }))
    .sort((a, b) => order[a.access] - order[b.access]);
}

function getFsdevCommandAccess(name) {
  if (READ_COMMANDS.has(name)) {
    return "read";
  }
  return WRITE_COMMANDS.has(name) ? "write" : "blocked";
}

/**
 * Split a line at its spaces, with single quotes, double quotes and backslash
 * as in a shell. There is no shell: |, ;, > and $() are plain text.
 */
export function parseCommandLine(line) {
  const text = String(line);
  // PHP receives C strings: a NUL would cut an argument after it was checked.
  if (text.includes("\0")) {
    throw new Error("The command contains a character that is not allowed.");
  }

  const args = [];
  let current = null;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    const next = text[i + 1];
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (
        char === "\\" &&
        quote === '"' &&
        (next === '"' || next === "\\")
      ) {
        current += next;
        i += 1;
      } else {
        current += char;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= "";
    } else if (/\s/u.test(char)) {
      if (current !== null) {
        args.push(current);
        current = null;
      }
    } else if (char === "\\" && next !== undefined) {
      current = (current ?? "") + next;
      i += 1;
    } else {
      current = (current ?? "") + char;
    }
  }
  if (quote) {
    throw new Error(`The command has a ${quote} that is not closed.`);
  }
  if (current !== null) {
    args.push(current);
  }
  return args;
}
