# Mutation testing

Status: **Proposed** (decision record). Mutation testing is an opt-in developer
workflow; it is not part of CI.

## Why line coverage is not enough

`make coverage` already reports a high statement and branch percentage, but
coverage only proves that a line ran, not that a test checked the result. The
same suite can execute the blueprint normalizer, the PHP wizard generator or the
Service Worker rewrite and still accept a wrong default, an inverted boolean, an
unescaped quote, or a persistence prefix that is off by one character.

Mutation testing makes small semantic changes to the production code (negate a
condition, remove a call, change a string or operator) and reruns the tests. A
change no test notices is a *surviving mutant*: behaviour the suite executes but
never checks.

## Decision

Adopt StrykerJS with its TAP test runner, in incremental mode, as a local
command:

- `npm run test:mutation`
- `make test-mutation`

Keep `node:test`/`node:assert/strict`, `c8` and Playwright. Stryker runs the
existing `tests/*.test.mjs` files unchanged; no second test framework is
introduced.

### Why StrykerJS and the TAP runner

- StrykerJS is the maintained JavaScript mutation-testing framework with an
  incremental mode and HTML/JSON reports.
- `@stryker-mutator/tap-runner` runs any process that prints TAP, including
  `node --test`, so the current suite needs no porting.
- The repository already uses `node:test`, `c8` and Playwright. Migrating to
  Jest or Vitest only to get finer mutation reporting would be a larger change
  than this pilot.

## Configuration

`stryker.config.json`:

- mutates the files listed below;
- discovers tests with `tests/*.test.mjs`;
- writes clear-text, progress, HTML and JSON reports under `reports/mutation/`;
- keeps incremental state in `reports/mutation/stryker-incremental.json`;
- uses `.stryker-tmp/` for sandboxes;
- uses informational thresholds of 80 % (high) and 60 % (low) and
  `thresholds.break: null`, so no run fails because of a score.

`src/generated/build-version.js` is generated and git-ignored, but the tests and
several modules import it. `make test-mutation` and `npm run test:mutation` run
`npm run build:version` first, so the file exists on disk before Stryker copies
the project into its sandbox. It is copied but not mutated (it is not in
`mutate`).

Run reports and sandboxes are git-ignored. Do not commit them.

## Scope

Mutated files, grown in three phases:

```text
Phase A — shared helpers and pure generators
src/shared/**/*.js
src/shell/blueprint-editor-core.js

Phase B — persistence, recovery and runtime adapters
src/runtime/bootstrap-paths.js
src/runtime/crash-recovery.js
src/runtime/fs-persistence.js
src/runtime/manifest.js
src/runtime/php-compat.js
src/runtime/wizard-script.js

Phase C — request entry points
sw.js
php-worker.js
```

This covers the pure shared helpers, the blueprint and PHP wizard generators, the
persistence and crash-recovery invariants, and the two request entry points.

Deliberately excluded:

- `src/runtime/bootstrap.js`, `src/runtime/addons.js`, `src/runtime/php-loader.js`
  and `src/runtime/vfs.js`: they orchestrate PHP, the VFS and the WASM loader.
  Their unit tests still run in `make test`; most mutants there would be
  equivalent or environment-dependent, and instrumenting them makes each run
  slower without adding useful signal.
- DOM-heavy shell orchestration (`src/shell/main.js`,
  `src/shell/blueprint-editor.js`), the remote host (`src/remote/main.js`), the
  networking wrapper, and the extractors under `lib/`.
- Generated worker bundles (`sw.bundle.js`, `dist/`), downloaded FacturaScripts
  core (`assets/facturascripts/`, `assets/manifests/`), vendored code
  (`vendor/`), coverage and report output, caches and installed agent skills.
- Browser E2E tests: mutation testing targets the Node unit suite only.

Excluding a file from `mutate` does not remove its tests; `make test` still runs
everything.

## Incremental runs

The first full run evaluates every mutant. Later runs compare source and test
files with the incremental report and reuse results for unchanged code, so an
immediate second run costs seconds instead of minutes. Delete
`reports/mutation/stryker-incremental.json` (or pass `--force`) to force a full
re-run. Re-run a phase from scratch when changing the Stryker configuration or
when results look inconsistent.

Run the phases as the scope grows: add a file to `stryker.config.json`, run the
changed scope, triage its survivors, then run the full scope once more. The
incremental file always reflects the last result per mutant.

## Interpreting survivors

Read the HTML report per file; do not chase the score. Classify each survivor:

- **missing behavioural assertion** — add a focused test for the observable
  effect;
- **untested branch/edge case** — cover empty, null, invalid and boundary input;
- **security-sensitive gap** — prioritise escaping, scoping, persistence prefix
  matching, cache ownership and request replay;
- **equivalent mutant** — the change cannot alter behaviour (for example a
  redundant guard that a later check already enforces);
- **cosmetic** — progress/log wording, diagnostic text, or an incidental label;
- **tooling limitation** — the TAP runner treats a test file as one test and
  cannot detect static mutants.

Do not add tests that merely reproduce production logic, assert incidental
internals, or exist only to kill harmless strings. Do not add blanket
`// Stryker disable` comments or mutation exclusions to raise the score.

### Why there is no enforced threshold

The suite is not at 100 %, and some surviving mutants are equivalent or purely
diagnostic. A hard threshold would either fail on those or push contributors to
add low-value tests. The 80/60 thresholds are informational only. Revisit this
decision when a full run is routinely easy to interpret.

### Why it is not in CI

A full run takes minutes on the development laptop and uses most CPU cores; the
incremental state is a local file. CI should stay focused on tests, coverage,
lint and E2E. If this becomes a scheduled job later, cache the incremental file
and keep it out of required checks.

### Known runner limitations

- A test is always a test file: the report names the file that killed a mutant,
  not the individual test.
- Each test file runs in its own process, so runs are slower than Jest/Vitest.
- Static mutants (executed only while a module loads) are not detected.
- Incremental reuse can hide a changed test if the source/test hashes are
  thought unchanged; `--force` or deleting the incremental file gives a clean
  measurement.
- A mutant that makes a test file crash (for example an unguarded `data.kind`
  read on a `null` message) is reported as an instrumentation error rather than
  a kill. Delivering hostile host messages directly to the registered listener
  keeps those mutants as normal test failures where possible.

## Measured results

Environment: Node.js 26, 10-core macOS laptop, 9 Stryker workers. Initial
figures were measured when each phase entered the scope; final figures come from
one full run of the final scope (`make test-mutation`).

| Module | Initial | Final |
| --- | ---: | ---: |
| `src/shared/blueprint.js` | 85.08 | 87.30 |
| `src/shared/config.js` | 91.38 | 94.83 |
| `src/shared/core-versions.js` | 79.63 | 83.33 |
| `src/shared/monitoring.js` | 75.34 | 81.51 |
| `src/shared/paths.js` | 81.87 | 85.71 |
| `src/shared/protocol.js` | 100.00 | 100.00 |
| `src/shared/scope-ownership.js` | 94.44 | 100.00 |
| `src/shared/service-worker-support.js` | 92.50 | 92.50 |
| `src/shared/storage.js` | 96.15 | 96.15 |
| `src/shared/sw-asset-cache.js` | 86.79 | 96.23 |
| `src/shell/blueprint-editor-core.js` | 72.26 | 95.62 |
| `src/runtime/bootstrap-paths.js` | 40.00 | 100.00 |
| `src/runtime/crash-recovery.js` | 80.56 | 81.12 |
| `src/runtime/fs-persistence.js` | 82.77 | 83.15 |
| `src/runtime/manifest.js` | 94.74 | 94.74 |
| `src/runtime/php-compat.js` | 84.36 | 88.93 |
| `src/runtime/wizard-script.js` | 30.77 | 85.71 |
| `sw.js` | 79.74 | 83.46 |
| `php-worker.js` | 79.89 | 83.19 |

Phase aggregates over the final scope (Stryker counts timeouts as detected;
covered score excludes no-coverage mutants):

| Phase | Mutants | Killed | Timeout | Survived | No coverage | Covered score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A: shared + editor core | 1,587 | 1,391 | 6 | 181 | 9 | 88.53 |
| B: persistence + runtime | 1,224 | 990 | 40 | 184 | 10 | 84.84 |
| C: `sw.js` + `php-worker.js` | 889 | 714 | 27 | 133 | 15 | 84.78 |
| **Total** | **3,700** | **3,095** | **73** | **498** | **34** | **86.42** |

Overall mutation score including no-coverage mutants: 85.62 %. Instrumentation
and runtime errors: 0. The immediate unchanged incremental run reused all 3,700
results and finished in 22 seconds (25 s wall time including the build-version
step and the sandbox copy).

### Remaining survivors

Most remaining survivors fall into four groups and were left in place on
purpose:

- log/progress text, HTML page titles and diagnostic labels (cosmetic): for
  example `php-worker.js`'s loading page title and the `sw-debug` detail strings;
- redundant defence-in-depth guards (equivalent): optional chaining around
  values a caller already guarantees, `pathname || "/"` on a pathname the URL
  parser never leaves empty, and empty `catch` bodies that only skip an
  unreadable file;
- IndexedDB plumbing in `fs-persistence.js` whose failure modes the in-memory
  double cannot distinguish, plus unreachable defensive fallbacks;
- `crash-recovery.js` bounded-collection guarding around a `skip` callback that
  is always provided, and `size > 0` checks whose false branch restores nothing
  either way.

Real gaps found and fixed are listed below.

## Behavioural gaps found and fixed

- Wizard generation only asserted that strings appeared: missing fallbacks,
  boolean coercion by truthiness, and quote/backslash escaping were unchecked.
  Tests now pin every default, both flag literals, and the escaped PHP literal
  for a company/user/address containing quotes and backslashes.
- `normalizeBlueprint` did not assert that an `_unique` field other than the
  primary key leaves the primary key unset, that empty settings groups are
  dropped, that a non-string `$schema` falls back to the bundled schema, or that
  a missing imported payload is a blueprint rather than a snapshot.
- `sw-asset-cache` did not pin the bare `/index.php` route, `max-age=0`,
  `max-age=10foo`, `min-max-age=3600`, `.woff`, or an extension followed by a
  path segment.
- `monitoring` did not assert `in_app`, the `generic` mechanism, the seconds
  timestamp, `localhost`/`127.0.0.1` detection, `keepalive`, a non-function
  fetch, a deliverer that returns no promise, frames without a function name, or
  `<anonymous>` frame skipping.
- `paths` did not cover `[::1]`, case-insensitive `localhost`, or the absence of
  a proxy URL.
- `scope-ownership` did not cover a missing `navigator` while resolving the
  default `navigator.locks`.
- `blueprint-editor-core` did not pin compact JSON tokens, whitespace before a
  key colon, exponent/negative numbers, non-string input, or plugin pluralisation.
- Persistence/recovery now assert the exact byte limit is inclusive, the 16 MiB
  default checkpoint bound, and the runtime path constants.
- The Service Worker now has tests for shell-file prefixes that must never be
  scoped even from a scoped referrer, bare `/assets` vs `/assets/`,
  `application/xhtml+xml` rewriting, `tel:`/`data:` and `data-*-url` attributes,
  a response with no `Location` header, POST to a static-looking path, a
  registration scope without a trailing slash, and `/dist/x.wasm/extra`.
- The PHP worker now asserts monotonic progress values, the untimed-step value,
  `bootstrapped: true`, HEAD staying out of the static fast path, and the
  restart boundary at exactly the minimum request count. Host messages are
  delivered directly to the listener so null-message mutants fail one test
  instead of crashing the tap process.

## Production bug fixed

`sw.js`'s `decodeHtmlAttributeEntities()` decoded named and numeric entities in
a single pass (the `&lt;`/`&gt;`/double-decoding bug from the Nextcloud and
Moodle pilots was already fixed here in #186), but it still called
`String.fromCodePoint()` without validating the numeric value. An HTML page with
an attribute such as `href="&#x110000;"` (or any decimal/hex value above
U+10FFFF) threw `RangeError: Invalid code point`, which escaped the rewrite,
rejected the fetch handler and blanked the scoped page.

The fix validates the parsed code point and returns the original entity text
when it is non-finite, negative or above U+10FFFF, so hostile numeric entities
stay inert while U+0000 and U+10FFFF still decode. The regression test covers
hex, decimal, huge and boundary values and asserts the response is still
rewritten. Proper HTML re-escaping is preserved: a decoded quote is still
re-encoded before it is interpolated into the attribute.

## Follow-up work

- Decide whether to add `src/runtime/bootstrap.js` and `php-loader.js` to the
  scope; both need a richer WASM/VFS double to be worth instrumenting.
- Consider a scheduled (not required) mutation job with a cached incremental
  file.
- Revisit the tap runner if per-test attribution becomes necessary.
