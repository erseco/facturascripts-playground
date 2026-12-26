# AGENTS.md — FacturaScripts Playground

Read only the guidance relevant to the task. Keep repository-wide constraints here;
put domain details in the existing skills and documentation. If a guide disagrees
with the implementation, verify the current code before restoring old behavior.

## Working conventions

- Branch names must be English and start with `feature/` or `hotfix/`; rename
  nonconforming branches before pushing or opening a PR. Never use `codex/`.
- For library/API/CLI questions, resolve the library in Context7 and query current
  documentation. General code review and business-logic refactoring do not need it.
- Complete requested edits and relevant local verification without asking between
  routine steps. Report what was checked and any blocker.
- Keep ESM and the existing path helpers: URL paths and POSIX filesystem paths
  are different. Do not add framework dependencies without an explicit requirement.

## Runtime and build map

FacturaScripts runs through the shell, remote host, Service Worker, bundled PHP
worker, and `src/runtime/{php-loader,php-compat,bootstrap,vfs}.js`.
`scripts/dev-server.mjs` serves the static app locally.

| Task | Command |
|------|---------|
| Prepare dependencies/runtime/worker | `make prepare` |
| Build core bundle | `make bundle` |
| Build and serve | `make up` |
| Serve existing assets | `make serve` (port 8085) |
| Run incremental mutation tests | `make test-mutation` (slow, local only) |

Build requirements: Node >= 22.15 (native zstd), npm, Composer, Git. Core ships as
streaming `tar.zst`, with no ZIP core fallback; see
[bundle design](docs/streaming-tar-zst-core-bundle.md). ZIP remains the plugin format.
Keep `scripts/build-facturascripts-bundle.sh`, manifest generation, and runtime
extraction aligned. Generated output is under `assets/facturascripts/`,
`assets/manifests/`, and `dist/`.

`scripts/zip-proxy-worker.js` mirrors `scripts/github-proxy-worker.js` from
`ateeducacion/moodle-playground`. Edit it there and re-sync; do not diverge here.

## FacturaScripts invariants

- Core lives at `/www/facturascripts`; mutable DB/config/session paths are under
  `/persist/mutable`. SQLite is `/persist/mutable/db/facturascripts.sqlite`.
  Keep `Dinamic`, `MyFiles`, and `Plugins` writable and foreign keys enabled.
- SQLite comes from the `erseco/facturascripts` fork. `FS_CHANNEL=dev` selects
  `feature/add-sqlite-support`; `stable` selects the generated
  `feature/add-sqlite-support-stable`. Never commit manually to that generated
  stable branch. Local source overrides use `FS_REF` and `FS_REF_BRANCH`.
  See the [channel design](docs/superpowers/specs/2026-07-31-sqlite-version-branches-design.md)
  and current build scripts when changing source selection.
- `?db=mysql` (experimental) runs the unmodified `MysqlEngine` through the global
  `mysqli` class of `php/mysqli.php` and the bundled `mysql-shim` library, on
  `/persist/mutable/db/facturascripts.mysql.sqlite`. A mode switch is a clean install.
  Without the flag nothing may change. See
  [docs/development.md](docs/development.md#dialecto-mysql-experimental-dbmysql).
- `facturascripts-fs-journal:<scope>` persists mutable state; clean boot clears it.
  OPcache bytecode (`/internal/shared/opcache`) is not persisted: the bundle is
  re-extracted with fresh mtimes every boot, so a journaled cache never validated.
  Boots delete the retired `facturascripts-opcache:*` stores. OPcache runs by
  default (`"opcache": true`: the worker reports the `uwsgi` SAPI); `?opcache=0`
  or the Info panel's OPcache checkbox (which reloads only the runtime iframe)
  turns it off, leaving it inert under the `wasm` SAPI on PHP <= 8.4; see
  [docs/development.md](docs/development.md#opcache-cache-de-bytecode-php).
- First deploy uses `Plugins::deploy(true, true)` to populate controller/page data;
  otherwise `users.homepage` foreign keys can fail. Wizard defaults and company/
  warehouse records must exist before the admin user is saved.
- Use `FacturaScripts\Dinamic` models for application behavior. Plugin installation
  uses PHP `ZipArchive` and `Plugins::add`/`enable`. Every boot must reinstall
  blueprint plugins because `Plugins/` is not persisted; matching fingerprints only
  reuse the saved ZIPs and skip settings/seed data.
- Keep `/internal/shared/auto_prepend_file.php` reseeding Forja cache files and the
  `Cache.php` protection against deleting `forja_*`. JS fetch interception does
  not block PHP curl. Removing the protections reintroduces update timeouts.
- Keep `opcache.file_cache_only=1` and Intl disabled. The current browser deployment
  does not rely on shared-memory OPcache or require ICU.
- FacturaScripts uses `parent.document.location` and row `data-href` navigation.
  Preserve the SW's parent override and rewriting of `data-href` alongside normal
  link/form attributes so navigation stays inside the scoped runtime.
- When changing blueprint semantics, keep schema, `src/shared/blueprint.js`,
  `src/runtime/addons.js`, fingerprints, [blueprint docs](docs/blueprint-json.md),
  and tests aligned.

Consult the relevant entries of [the technical log](CHANGELOG-TECHNICAL.md) for
runtime/deploy/cache decisions; unrelated edits do not require reading the entire
history. Use [development](docs/development.md) for local workflow and
[WordPress Playground notes](docs/wordpress-playground.md) for upstream integration.
Preserve existing decisions unless the task explicitly changes them.

## Shared runtime constraints

- The shell's `#site-frame` hosts `remote.html`, which hosts `#remote-frame` for
  `/playground/<scope>/<runtime>/...`. Preserve root and subpath hosting, scoped
  redirects, query strings, and HTML-escaped links/forms when changing routing.
- PHP state and PDO connections reset per execution. SQLite must remain a file in
  MEMFS, never `:memory:`. Preserve the core/mutable separation; do not copy the
  entire core into persistent storage on boot.
- Mutable data is journaled to IndexedDB and restored for reloads. Scope normally
  comes from `sessionStorage`; new tabs normally get a new environment. A Web Lock
  allows one active tab per scope: a duplicated tab or repeated `?scope=` reports a
  conflict, and a missing Web Locks API fails closed. Closing a tab does not
  guarantee deletion of the underlying IndexedDB database.
- A different blueprint source or Reset Playground forces a clean boot; reloading
  the same blueprint retains the journal. Keep journaling active after clearing it.
  Source identity is defined in `src/shared/paths.js` and handled by the shell.
- Normalize journal operations before hydration to avoid copying every repeated
  SQLite write. Keep recovery checkpoints coherent; replay only safe GET/HEAD
  requests after a crash, with restart-loop guards intact.
  Snapshot the SQLite DB together with its `-journal` file: without it, a crash
  mid-transaction leaves a damaged DB. Reset `forceCleanBoot` after a clean
  boot, or crash recovery wipes the data.
- Worker and Service Worker changes, including their runtime/blueprint imports,
  require `npm run build-worker`. Clear Service Worker caches before manual
  verification; Reset Playground and `?clean=1` clear data, not stale code bundles.
- Keep the classic Service Worker bundle at the app root so its scope covers the
  application. Generated assets and bundles must not be hand-edited unless the
  task specifically concerns build output.

## Verification and debugging

Use `package.json`, `Makefile`, and `playwright.config.mjs` for current commands
and runner settings. `make test` runs Node unit tests; `make lint` checks code;
`make format` applies formatting; `npm run test:e2e` runs browser tests.
`make test-mutation` runs StrykerJS over the scoped modules
([mutation testing](docs/mutation-testing.md)); it is an incremental, local
workflow and is not part of CI. Run checks appropriate to the changed behavior.
Documentation-only edits need link/frontmatter checks; they do not require
rebuilding PHP or running every E2E.

Run one unit file with `make build-version && node --test tests/<name>.test.mjs`;
`npm test` alone does not generate the ignored `src/generated/build-version.js`.
CI also runs `mkdocs build --strict`, so broken links in `docs/` fail the build.

For runtime changes, verify clean boot, reload, and the affected UI flow. Reuse the
existing specs in `tests/e2e/`: an enabled `#address-input` is a shell readiness gate,
not proof that application content rendered. Check content in the nested
`#remote-frame` when that is the behavior under test. Default credentials and
runtime choices are in `playground.config.json`.

Do not run sibling playground tests against a shared port: `reuseExistingServer`
can connect tests to the wrong app. For an isolated external server use its own
`PORT`, `PLAYWRIGHT_BASE_URL`, and `PLAYWRIGHT_EXTERNAL_SERVER=1`.

## Skills

Load a skill when the task needs its guidance; apply only relevant checks.

| Skill | Use for |
|-------|---------|
| [facturascripts-internals](.agents/skills/facturascripts-internals/SKILL.md) | Application-specific PHP, install, plugins/addons, and provisioning |
| [wp-playground-php-wasm](.agents/skills/wp-playground-php-wasm/SKILL.md) | PHP runtime, adapters, ini, networking |
| [wasm-browser-runtime](.agents/skills/wasm-browser-runtime/SKILL.md) | MEMFS, extraction, journaling, routing/recovery |
| [e2e-playwright](.agents/skills/e2e-playwright/SKILL.md) | Playwright test authoring and debugging |
| [unit-testing](.agents/skills/unit-testing/SKILL.md) | Node unit tests and PHP generator checks |
| [github-actions-hardening](.agents/skills/github-actions-hardening/SKILL.md) | Writing or reviewing .github/workflows/*.yml |
| [playwright-cli](.agents/skills/playwright-cli/SKILL.md) | Terminal-driven browser exploration |

### Skill maintenance

Installed skills live in `.agents/skills/`; `.claude/skills/` contains symlinks to
those directories. Keep one copy. `gh skills` is an alias of `gh skill`.

```bash
gh skill list --scope project
gh skill update --dir .agents/skills --dry-run
```

The two vendored skills are `github-actions-hardening` (github/awesome-copilot)
and `playwright-cli` (microsoft/playwright-cli). Keep their contents and `metadata.github-*` provenance
verbatim. Fix upstream and reinstall; do not edit the local copies. Domain skills
remain local and have no GitHub provenance.

The four technical skills (`wp-playground-php-wasm`, `wasm-browser-runtime`,
`e2e-playwright`, `unit-testing`) are shared from `ateeducacion/moodle-playground`
and installed with `gh skills`. Keep their installed content/provenance unchanged;
fix the source in Moodle, merge it, then update here through the normal PR flow.
Application-specific guidance belongs in [runtime references](.agents/references/php-wasm-runtime.md)
and [testing references](.agents/references/playground-testing.md), outside the
installed folders so updates cannot overwrite it. Domain/blueprint skills stay local.

To install or refresh a shared skill from the merged source, use its exact path:

```bash
gh skills install ateeducacion/moodle-playground .agents/skills/wp-playground-php-wasm --agent github-copilot --force
```

Use the corresponding path for each of the other three skills; do not install all
Moodle skills. Keep matching `.claude/skills/` symlinks to the installed directories.

`.github/workflows/update-agent-skills.yml` opens weekly update PRs. Review prompt
diffs as behavior changes. Scope manual updates to `.agents/skills` so unrelated
user skills are untouched. Keep in-house descriptions short and task-specific;
link to conditional details instead of copying manuals or volatile inventories.

Repository conventions override vendored guidance. For GitHub Actions,
first-party `actions/*` stay on major tags maintained by Dependabot; third-party
actions use commit SHAs with version comments. Apply requested hardening edits.
Use the CLI skill for terminal browser exploration, not its plan/generate flow
for test authoring. Do not install WordPress Blueprint skills: shared step names
hide incompatible schemas; this project's schema and blueprint docs are authoritative.

Exceptions in the skill-update workflow: `peter-evans/create-pull-request` stays on
`@v8`; `erseco/update-agent-skills` is pinned to a reviewed commit SHA (#239).
