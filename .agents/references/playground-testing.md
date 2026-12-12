# FacturaScripts testing reference

Local details for the shared testing skills. Read only the relevant section.
This reference stays outside remotely installed skill directories.

## Unit tests

- Tests are tests/*.test.mjs; use make test or node --test with a specific file.
  They import source directly with node:test and node:assert/strict.
- Use blueprint.test.mjs for grouped settings, plugins, seed normalization, and
  fingerprint behavior; wizard-script.test.mjs protects deploy/default ordering.
- bootstrap-prepend.test.mjs protects Forja cache preparation. Persistence tests
  cover PHP-version plus bundle-hash OPcache isolation. Preserve those contracts.

## Mutation testing

- `make test-mutation` / `npm run test:mutation` run StrykerJS with the TAP
  runner over tests/*.test.mjs. Scope, reporters and incremental state live in
  stryker.config.json; the HTML report is reports/mutation/index.html. It is a
  local, incremental workflow and is not in CI. See [mutation testing](../../docs/mutation-testing.md).
- Both commands generate `src/generated/build-version.js` first: tests import
  it, and Stryker copies the working tree into its sandbox.
- Triage survivors per file; add behavioural assertions to the existing test
  files. Do not chase log/progress strings or add blanket Stryker exclusions.
  `sw.js`'s entity decoder and the persistence/recovery prefix and byte-limit
  boundaries are the security-sensitive areas to check first.
- Delete reports/mutation/stryker-incremental.json (or pass `--force`) to force
  a full re-run after changing the configuration.

## E2E

- tests/e2e/shell.spec.mjs has a local waitForRuntimeReady helper using the enabled
  address bar and scoped #site-frame source. There is no Moodle helpers.mjs API.
  For app content, target #site-frame then #remote-frame and wait for real content.
- playwright.config.mjs owns timeouts and startup. The server command uses 8085;
  changing PLAYWRIGHT_BASE_URL alone does not change that command. For another
  port, start an external server and set PLAYWRIGHT_EXTERNAL_SERVER=1 plus its URL.
- Use npm run test:e2e or npx playwright test tests/e2e/shell.spec.mjs. Do not copy
  Moodle's browser-project names or PLAYWRIGHT_PORT setting into this repository.
- Reload tests must wait for relevant journal writes and assert retained app data.
  Reset/different blueprint source clears state. Storage policy is in
  [runtime reference](php-wasm-runtime.md).
