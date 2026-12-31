# Technical Decision Log

This file documents key technical decisions, investigations, and their rationale.
AI agents working on this codebase should read this file to understand why things
are the way they are and avoid re-investigating solved problems.

---

## fsdev console

**Date:** 2026-12-31
**Context:** The console of Omeka S Playground (ateeducacion/omeka-s-playground#323) and
Nextcloud Playground (ateeducacion/nextcloud-playground#198), for FacturaScripts.
**Decision:** run [fsdev](https://github.com/elguitarraverde/fsdev) in the PHP runtime of
the site, in the request queue.

- fsdev is part of the core bundle, with its own `vendor/`, at a fixed commit of the
  branch `playground` of `erseco/fsdev`. It adds 1.9 MB before compression. There is no
  PHAR of fsdev yet, and a separate download would need one.
- `src/shared/fsdev-commands.js` lists the commands that run. The worker enforces it.
- There is no isolated runtime: a command takes milliseconds, and there is no data to copy.
- `plugin:enable` and `plugin:disable` last until the next reload, as in the Plugins page,
  because `Plugins/` is not persisted.

---

## Official FacturaScripts with MySQL as the only database

**Date:** 2026-12-26
**Context:** The SQLite engine only existed in our fork (NeoRazorX/facturascripts#1908),
which had to follow every release. The MySQL mode below runs the official code.
**Decision:** build from the official release ZIP (`stable`) and from upstream `master`
(`dev`), and remove the SQLite mode, its generated branch and its workflow.

- `?db=mysql` links still work: the parameter is ignored.
- Data saved with the SQLite engine is not converted. The new bundle starts a clean
  site, and the boot that resets the scope deletes the old database file.
- Right after a release, `master` can have the same version as `stable`. Manifests are
  named by version, so only `stable` is published then.
- This replaces the entry "SQLite por canal en vez de por version".

---

## Experimental MySQL dialect with `?db=mysql`

**Date:** 2026-12-26
**Context:** Ported from ateeducacion/moodle-playground#473 (ADR-0056) and
ateeducacion/omeka-s-playground#288 (ADR-0037). The SQLite engine only exists
in our fork, so plugins with MySQL-only SQL fail on it.
**Decision:** reuse their `mysql-shim` library, now in erseco/mysql-shim and pinned
by commit, and leave the FacturaScripts core unpatched. `MysqlEngine` only needs the global `mysqli`
class, which PHP WASM lacks, so `php/mysqli.php` defines it.

- The class is loaded from `auto_prepend_file.php`. Omeka uses php-wasm's
  preload directory, but this playground replaces the prepend file that reads it.
- `autocommit(false)` does nothing: `DataBase::exec()` already opens and commits
  its own transactions, and the library would otherwise load the translator and
  open a transaction for every `SELECT`.
- The database mode is part of `manifestVersion`, so a scope reopened in the
  other mode is reinstalled and its blueprint is seeded again.
- `INSERT` statements over 32 KB run in batches. Whole, the cities seed took
  about 190 MB to parse and exceeded the 256 MB limit on PHP 8.1.
  The batches share a savepoint, or a transaction when none is open, so a
  failed statement inserts no rows, as in MySQL.

**Checked** on native PHP 8.3, both modes: same row counts in the 83 tables, no
`ALTER` on a second structure check, the same totals for an invoice, and the
same content in 188 page requests except for the order of accented and
lower-case names.

---

## Restaurar los complementos al recargar la misma configuración

El 18 de diciembre de 2026 se reprodujo un 404 al recargar una demo cuyo
destino era un controlador de un complemento. El registro de instalación
y los ZIP se recuperaban de `/persist`, pero el árbol nuevo de PHP aún
no contenía los archivos de `Plugins/`.

La instalación de los complementos se ejecuta en cada arranque. Cuando
coinciden el manifiesto y la configuración, se reutilizan los ZIP guardados
y se omiten los datos iniciales y los ajustes. El cambio de OPcache en las
pruebas del navegador comprueba que la nueva instancia de PHP puede ejecutar
el complemento con una sola descarga.

## Service Worker script URL depends only on the build

**Date:** 2026-10-22
**Context:** erseco/facturascripts-playground#196 (same bug as
ateeducacion/nextcloud-playground#140). The shell and the remote host
registered `sw.bundle.js?v=…&scope=…&runtime=…&core=…`. `sw.js` reads none
of those parameters, but a different script URL makes the browser install a
new worker in the same registration, and `skipWaiting()` + `clients.claim()`
activated it under every other open tab.
**Decision:** both registration sites use `serviceWorkerScriptUrl()` in
`src/shared/service-worker-support.js`, which versions the script with
`v=BUILD_VERSION` only (as moodle-playground's
`registerVersionedServiceWorker` does). A redeploy still replaces the worker;
opening another scope or switching the PHP version does not. The e2e
"a new scope reuses the Service Worker of the open tabs" covers it.

---

## OPcache file cache on by default

**Date:** 2026-10-19
**Context:** Ported from moodle-playground ADR-0046
(ateeducacion/moodle-playground#369). Closes the soak test in
erseco/facturascripts-playground#164. "OPcache file cache validation and
experimental activation" below kept the `uwsgi` SAPI switch behind
`"opcache": false`. Moodle Playground's soak test
(ateeducacion/moodle-playground#353, Playwright on the public site, 2026-10-19)
measured, with the cache off → on:

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Warm navigation (`/my/` visible) | 1036 → 466 ms | 2342 → 1102 ms | 801 → 401 ms |
| Cold install | 46.6 → 44.3 s | 77.5 → 58.3 s | 45.1 → 49.9 s |
| Same-tab reload | same | same | same |

Peak RSS of the browser process tree over a 40-navigation session was ~400 MB
lower with the cache (2009/2063 vs 2483/2439 MB), with no PHP memory errors,
WASM traps or crash recoveries. The runtime, cache settings and SAPI switch are
the same code here; the SAPI audit below found no FacturaScripts branch on the
name.

### Decision

- `playground.config.json` ships `"opcache": true`. `isOpcacheEnabled()` is
  unchanged: a URL value still wins and a config without the key means off.
- `?opcache=0` and the Info panel checkbox (now checked by default, label no
  longer says "experimental") turn it off without resetting the scope.
- Not measured separately on FacturaScripts or on a real low-memory device.
- `tests/e2e/opcache-canary.spec.mjs` checks that a rewritten PHP file runs its
  new code with the cache on and off. Blueprints have no `writeFile` step, so
  the canary ships as a plugin ZIP served in place of the addon proxy.

**Files:** `playground.config.json`, `index.html`, `src/shared/config.js`,
`src/runtime/php-loader.js`, `src/shell/main.js`, `tests/e2e/shell.spec.mjs`,
`docs/development.md`, `README.md`, `AGENTS.md`

---

## Service Worker skips cross-origin requests

**Date:** 2026-10-19
**Context:** Ported from moodle-playground ADR-0045
(ateeducacion/moodle-playground#363, #364). Firefox never settles
`event.respondWith(fetch(event.request))` in a Service Worker when the response
is a cross-origin redirect: `https://raw.githubusercontent.com//owner/...`
answers 307 with a relative `Location`. The PHP worker is a client of the SW, so
blueprint downloads of such URLs hung forever (Firefox 155: 200 without the
pass-through, hung through it; Chromium fine either way).

### Decision

- The fetch listener returns before `respondWith()` (and before buffering the
  body) when `shouldInterceptRequest()` is false, i.e. for every cross-origin
  request; the browser fetches them natively. The pass-through added nothing.

**Files:** `sw.js`, `src/shared/service-worker-support.js`,
`tests/service-worker-support.test.mjs`

---

## Journal flush before the OPcache restart

**Date:** 2026-10-17
**Context:** Ported from ateeducacion/nextcloud-playground#107. The `/persist`
journal flush is debounced (1.5 s). `flushNow()` only looked at `pendingOps`,
so when a debounced flush had already drained them and was still inside its
IndexedDB transaction it returned at once; a caller that then tore the worker
down aborted that transaction and lost the batch. The info panel's OPcache
toggle (#165) restarted the runtime iframe without flushing at all.

### Decision

- `flushNow()` awaits the in-flight flush (`flushQueue`) before checking
  `pendingOps`.
- The OPcache-only "Apply & Reload" path asks the worker to flush first: the
  shell posts `flush-persistence` to the runtime host, which forwards it to the
  worker; the worker calls the runtime's `flushPersistence()` and answers
  `persistence-flushed` ("Persistence journal flushed." in the Logs tab). The
  shell waits up to 60 s, then restarts anyway and logs it.
- Out of scope: F5 and the restart button still reload without flushing.

**Files:** `src/runtime/fs-persistence.js`, `php-worker.js`,
`src/remote/main.js`, `src/shell/main.js`, `tests/fs-persistence.test.mjs`,
`tests/e2e/shell.spec.mjs`, `docs/development.md`

---

## OPcache file cache validation and experimental activation

**Date:** 2026-10-17
**Context:** Ported from moodle-playground ADR-0038 and ADR-0039
(ateeducacion/moodle-playground#343, #344). php-src <= 8.4 only starts OPcache
for a whitelist of SAPI names, and php-wasm reports `wasm`, so the file cache
configured since "OPcache isolation across core versions" has been inert on
PHP 8.1-8.4. PHP 8.5 removed the whitelist (php-src `3088d6406847`): on the
PHP 8.5 runtime the cache was live with `validate_timestamps=0`, so a PHP file
rewritten within the session (Plugins::deploy regenerating `Dinamic/`, plugin
installs) kept executing its old bytecode, and every `php.run({ code })`
snippet shared the single cache entry of `/internal/eval.php`.
`opcache_reset()`/`opcache_invalidate()` are no-ops in file-cache-only mode.

### Decision

- `opcache.validate_timestamps=1`, `opcache.revalidate_freq=0`; PHP's default
  2 s `file_update_protection` is kept so a stored `.bin` always predates a
  rewrite of the same second. `/internal/eval.php` is listed in
  `opcache.blacklist_filename`, written by the loader before the first request.
- Experimental activation on PHP <= 8.4: `"opcache": false` in
  `playground.config.json` (default) and `?opcache=1|0` in the URL, forwarded
  shell → remote → worker. When on, the loader calls `php.setSapiName("uwsgi")`
  before the first request. php-wasm itself ignores the name; PHP compares it
  against its whitelist and `php_sapi_name()` reports it.
- SAPI audit of the shipped bundle (2026.51, `Core/` + `vendor/`), every
  `php_sapi_name()`/`PHP_SAPI` check:

  | File:line | Branch | Under `uwsgi` |
  | --- | --- | --- |
  | `Core/Kernel.php:395` | `PHP_SAPI === 'cli'` | false, as under `wasm` |
  | `Core/CrashReport.php:158` | `php_sapi_name() === 'cli'` | false, as under `wasm` |
  | `Core/Translation/updater.php:19` | `php_sapi_name() !== "cli"` (exit) | true, as under `wasm` |
  | `Core/Controller/Cron.php:108,316,349` | `PHP_SAPI === 'cli'` / `!= 'cli'` | unchanged |
  | `vendor/autoload.php:11` | `PHP_SAPI === 'cli' \|\| PHP_SAPI === 'phpdbg'` | false, as under `wasm` |
  | `vendor/phpmailer/phpmailer/src/PHPMailer.php:850` | `strpos(PHP_SAPI, 'cli') !== false` | false (`html` debug output), as under `wasm`; `cli-server` would flip it |
  | `vendor/twig/twig/src/Extension/DebugExtension.php:28` | `'cli' === \PHP_SAPI` | false, as under `wasm` |

  `uwsgi`, `cgi`, `fpm` and `apache` never appear as literals. A `cgi*` name was
  rejected because PHP's CGI SAPIs emit a `Status:` header instead of the HTTP
  status line.
- The cross-session OPcache journal (`facturascripts-opcache:<php>:<core sha>`,
  "OPcache isolation across core versions" below) is removed, mirroring
  nextcloud-playground#105. The bundle extractor gives every file the boot's
  `mtime`, so with timestamp validation no restored `.bin` ever validated: the
  store had no cross-session benefit and, once the cache is live, every
  debounced flush rewrote thousands of `.bin` files (Nextcloud Playground
  measured +10 s per clean boot). `initFsPersistence()` journals `/persist`
  only; `dropLegacyOpcacheJournals()` deletes the retired stores on every boot
  (the two names the current runtime could have used explicitly, every
  `facturascripts-opcache:*` name where `indexedDB.databases()` exists),
  fire-and-forget so a tab still holding a store open cannot block boot.
  Reloads recompile from scratch, which is the ephemeral model this playground
  follows.
- Info panel toggle (erseco/facturascripts-playground#164): the "OPcache file
  cache" checkbox under Configuration writes `?opcache=` into the shell URL
  (`opcacheUrlParam()` emits `1`/`0` only when the choice differs from the
  config default, `history.replaceState`) and reloads the runtime iframe with
  the same scope, so a new worker starts with the new SAPI name and `/persist`
  is kept. Only that change shows "Apply & Reload" plus a reload note; combined
  with a PHP or core version change the destructive "Apply & Reset" flow wins.
  A boot-time banner was rejected: the playground has no durable "dismissed"
  state, so it would nag on every boot.

**Files:** `src/runtime/php-loader.js`, `src/runtime/fs-persistence.js`,
`src/shared/config.js`, `src/shared/paths.js`, `src/shell/main.js`,
`src/remote/main.js`, `php-worker.js`, `playground.config.json`, `index.html`,
`src/styles/app.css`, `tests/php-loader-opcache.test.mjs`,
`tests/opcache-flag.test.mjs`, `tests/fs-persistence.test.mjs`,
`tests/e2e/shell.spec.mjs`, `docs/development.md`, `README.md`, `AGENTS.md`

---

## Service Worker asset cache policy and crash toolbar unlock

**Date:** 2026-10-16
**Context:** Ported from moodle-playground PR #341 (ADR-0034 and its crash
recovery follow-up) after a review of the shared shell/worker code.

### Decision

- `src/shared/sw-asset-cache.js` decides what the scoped page-asset cache
  stores: only `200`, non-HTML responses without `no-store`/`no-cache`. A path
  that only ends in `.js`/`.png` through PHP PATH_INFO needs an explicit
  `max-age`, because PHP can serve changing content at a stable URL. Cached hits
  are re-checked, so entries stored by the old "any 2xx" rule are bypassed.
- The page-asset cache is keyed by `BUILD_VERSION` (`fs-static-assets-<build>`)
  and `activate` drops older generations, including `fs-static-assets-v1`, which
  was previously cleared only on a clean boot and could serve a previous
  deploy's assets.
- After a crash on a request that is not replayed (POST), the worker still
  answers `503` without resending it, then boots the replacement runtime
  (`bootAfterUnreplayedCrash`). Its `ready` unlocks the toolbar that "Runtime
  rotation" locked; an AJAX POST never reloads the frame, so nothing else did.

---

## OPcache isolation across core versions

**Date:** 2026-07-22
**Context:** The version selector allows the same PHP runtime to boot different
FacturaScripts cores whose classes and interfaces are not bytecode-compatible.

### Decision

- Persist OPcache under a key composed of the PHP version and the exact core
  bundle SHA-256, rather than PHP version alone.
- Resolve the small core manifest before compiling PHP, then keep the bundle
  download parallel with runtime compilation as before.
- A rebuilt bundle or a stable/beta switch therefore receives a clean bytecode
  namespace while reloads of the exact same combination keep the OPcache speedup.

**Files:** `php-worker.js`, `src/runtime/bootstrap.js`,
`src/runtime/php-loader.js`, `src/runtime/fs-persistence.js`,
`tests/fs-persistence.test.mjs`

---

## SQLite por canal en vez de por version

**Date:** 2026-07-31
**Context:** El parche SQLite se aplicaba en tiempo de build desde un commit fijado a mano,
asi que los arreglos posteriores al pin no llegaban nunca al despliegue.

### Decision

- El playground construye desde dos ramas fijas del fork, elegidas por `FS_CHANNEL`:
  `feature/add-sqlite-support` (dev) y `feature/add-sqlite-support-stable` (stable).
- La rama stable se genera con `scripts/build-sqlite-branch.sh`: release oficial importada
  como commit mas el delta SQLite aplicado con `git cherry-pick`. Se sustituye asi el
  `patch` en tiempo de build, que fracasaba ante la deriva de contexto entre master y una
  release antigua.
- La regeneracion se decide comparando tres trailers del commit tip (`Release:`,
  `Delta-Id:`, `Generator-Id:`), de modo que la rama no se reescribe sin motivo pero si
  recoge cambios del delta o de la propia logica de generacion.
- El bloque de parcheo de `build-facturascripts-bundle.sh` desaparece, y la procedencia del
  manifest pasa a leerse del artefacto real en vez de reconstruirse.

Esto **deja sin efecto** el punto de la entrada anterior que decia que los ZIP oficiales
reciben la porcion runtime del commit SQLite fijado. Tambien cambia lo que se ofrece: el
canal beta oficial se sustituye por el build de desarrollo de la rama de trabajo.

**Files:** `.github/workflows/pages.yml`, `.github/workflows/sqlite-branches.yml`,
`scripts/build-sqlite-branch.sh`, `scripts/detect-official-versions.sh`,
`scripts/fetch-facturascripts-source.sh`, `scripts/build-facturascripts-bundle.sh`,
`src/shared/core-versions.js`

---

## Supported FacturaScripts release channels

**Date:** 2026-07-22
**Context:** Automated playground bundles without accumulating every upstream
release indefinitely.

### Decision

- Pages discovers the official `stable` and `beta` downloads from their
  `Content-Disposition` filenames.
- The build matrix is deduplicated when both channels point to the same version.
- Each version gets an immutable bundle and manifest; `latest.json` aliases the
  current stable manifest and `versions.json` drives the browser selector.
- Official ZIP builds receive the runtime-only portion of the fork's pinned
  SQLite commit. The build fails if that patch no longer applies, making an
  upstream compatibility break visible instead of publishing a broken bundle.
- Superseded betas and arbitrary historical releases are not retained. The
  official channels define the supported set.

**Files:** `.github/workflows/pages.yml`, `scripts/fetch-facturascripts-source.sh`,
`scripts/build-facturascripts-bundle.sh`, `src/shared/core-versions.js`,
`src/runtime/manifest.js`, `src/shell/main.js`, `src/remote/main.js`,
`php-worker.js`

---

## Selective persistence checkpoints and runtime tuning

**Date:** 2026-07-12
**Context:** Ported the crash-checkpoint and runtime-memory optimizations from the sibling Moodle playground, adapted to FacturaScripts paths and persistence model.

### What changed

- `fs-persistence.js` now supports selective flushing (`flushPendingOps`, `flushNow()`, `operationTouchesPathPrefix()`) with bounded preflight size checks before hydrating writes.
- `php-loader.js` exposes `php.flushPersistence()` to crash recovery and lowers WASM/OPcache memory overhead (`INITIAL_MEMORY=128MiB`, `ALLOW_MEMORY_GROWTH=1`, `opcache.jit=0`, `opcache.memory_consumption=96`, `opcache.interned_strings_buffer=16`).
- `crash-recovery.js` now treats `/persist/mutable` as the journal-backed mutable checkpoint for FacturaScripts, captures a bounded `MyFiles` fallback (excluding `Tmp` and `Log`), and refuses to pair a newer SQLite DB with an older mutable checkpoint.
- `php-worker.js` emits a high-watermark diagnostic after 1500 served requests so long-lived tabs can be reset proactively.
- `sw.js` extends the static-asset cache fast path to `.mjs` modules.
- `scripts/build-facturascripts-bundle.sh` trims extra non-runtime metadata/config files and explicitly fails if the final `tar.zst` bundle is missing.

### Why `/persist/mutable`

Moodle keeps file content under `/persist/moodledata/filedir`, so selective crash checkpoints can flush only that subtree before snapshotting the SQLite DB. FacturaScripts instead journals its mutable DB/config/session state under `/persist/mutable`, while plugin code and user files live under `/www/facturascripts/*`.

For this playground, the coherent crash checkpoint is therefore:

1. flush pending `/persist/mutable` journal ops into IndexedDB;
2. capture a bounded fallback copy of `MyFiles` (excluding cache/log folders) because those files are outside the journal;
3. capture the SQLite DB only if both steps succeed.

This avoids pairing a newer DB with older mutable files while still keeping crash-time memory bounded to 16 MiB for the extra fallback copy.

**Files:** `src/runtime/fs-persistence.js`, `src/runtime/php-loader.js`, `src/runtime/crash-recovery.js`, `php-worker.js`, `sw.js`, `scripts/build-facturascripts-bundle.sh`, `tests/fs-persistence.test.mjs`, `tests/crash-recovery.test.mjs`

---

## Migration from php-cgi-wasm to @php-wasm/web

**Date:** 2026-03-26
**Context:** Migrated from Sean Morris' `php-cgi-wasm` v0.0.9-alpha-32 to WordPress Playground's `@php-wasm/web` v3.1.13.

### What changed

| Aspect | Legacy (php-cgi-wasm) | New (@php-wasm/web) |
|--------|----------------------|---------------------|
| Cookie handling | `php.cookieJar.store()` API | `wrapPhpInstance` cookie Map + `php.setCookie()` |
| Curl | PHP polyfill shim (all calls intercepted) | Real curl extension in WASM (not interceptable via JS) |
| OPcache | None persisted | File-cache via IndexedDB journal |
| FS persistence | `syncfs()` per request | Async journal with 1.5s debounce |
| Static assets | All through PHP engine | Direct FS bypass in `wrapPhpInstance` |
| Crash recovery | None | Snapshot + automatic restart |

### Key issues found and fixed

#### 1. Autologin broken — `$user->save()` fails with FK constraint
**Root cause:** `Plugins::deploy()` was called WITHOUT `initControllers` (lost during migration). The `pages` table stayed empty, so `users.homepage → pages.name` FK violated on save.
**Fix:** Changed `Plugins::deploy()` → `Plugins::deploy(true, true)` in `buildInstallScript()`. Also reordered wizard to create empresa/almacen BEFORE user (FK on `idempresa`).
**Files:** `src/runtime/bootstrap.js`

#### 2. Forja HTTP timeouts (~60s delays)
**Root cause:** Legacy stack had a PHP curl shim that returned empty results for ALL HTTP calls. New stack uses real curl extension which goes through Emscripten networking — NOT through `globalThis.fetch` — so the JS fetch blocker doesn't intercept.
**Fix:** Pre-populate Forja cache files (`forja_builds.cache`, `forja_plugins.cache`) via `php.writeFile()` during bootstrap AND via PHP prepend on every request. `Cache::remember()` returns cached data immediately, curl callback never fires.
**Files:** `src/runtime/bootstrap.js` (mutableDirs + cache pre-population + prepend)

#### 3. PHP prepend not executing
**Root cause:** `@php-wasm/web` reads `auto_prepend_file` from `/internal/shared/php.ini`. The old code wrote the prepend to `/config/playground-prepend.php` and set the path in a file-based `/php.ini` at `/php.ini` — but @php-wasm never reads that file.
**Fix:** Changed `PLAYGROUND_PREPEND_PATH` to `/internal/shared/auto_prepend_file.php` (the default @php-wasm location). Removed the code in `php-loader.js` that emptied this file.
**Files:** `src/runtime/bootstrap.js`, `src/runtime/php-loader.js`

#### 4. php-compat.js was copy-pasted from omeka-s-playground
**Issue:** `DEFAULT_WEB_ROOT = "/www/omeka"`, User-Agent "OmekaPlayground/1.0", Omeka-specific comments.
**Fix:** Updated all references to FacturaScripts.
**Files:** `src/runtime/php-compat.js`

#### 5. Progress bar not updating during bootstrap
**Root cause:** `setRemoteProgress()` in `remote.html` ignored the `progress` parameter. Also, bootstrap progress messages from the worker went to the shell via BroadcastChannel but `remote.html` didn't listen to them.
**Fix:** Wired up `progressFillEl` and `progressPercentEl`. Added BroadcastChannel listener in remote for worker progress.
**Files:** `src/remote/main.js`, `remote.html`

#### 6. phpinfo button not working
**Root cause:** Shell sends `capture-phpinfo` to `remote.html` via postMessage. Remote didn't forward it to the PHP worker.
**Fix:** Added handler in `bindShellCommands` to forward `capture-phpinfo` to the worker.
**Files:** `src/remote/main.js`

### Performance decisions

#### Intl extension disabled
**Rationale:** FacturaScripts only needs bcmath, curl, fileinfo, gd, mbstring, openssl, simplexml, zip. Loading Intl adds ~27MB of ICU data to every session. Disabled via `loadWebRuntime(phpVersion)` without `{ withIntl: true }`.
**Impact:** Did not measurably improve PHP execution speed (the bottleneck is PHP interpretation in WASM, not memory). Kept disabled to reduce download size.
**Files:** `src/runtime/php-loader.js`

#### OPcache file_cache_only = 1
**Rationale:** @php-wasm default is `file_cache_only = 1` (file-only cache). We had set it to `0` (shared memory + file) but SharedArrayBuffer requires COOP/COEP headers which the playground may not have. With `file_cache_only = 0`, OPcache could silently disable itself.
**Files:** `src/runtime/php-loader.js`

#### default_socket_timeout = 1
**Rationale:** Safety net for any PHP stream-based HTTP calls that bypass the Forja cache. Limits socket operations to 1s. Note: this does NOT affect curl (which uses `CURLOPT_TIMEOUT` set by FacturaScripts to 10s).
**Files:** `src/runtime/php-loader.js`

#### Plugin install/enable was slow (~20s) — Cache::clear() deleted Forja cache
**Root cause:** `AdminPlugins::enablePluginAction()` calls `Cache::clear()` after enabling a plugin. `Cache::clear()` deletes ALL `.cache` files in `MyFiles/Tmp/FileCache`, including `forja_builds.cache` and `forja_plugins.cache`. After the clear, `privateCore()` calls `Forja::plugins()` and `Forja::canUpdateCore()` — both find no cache and trigger curl requests to `facturascripts.com` with 10s timeouts each. Total: ~20s delay.
**Why blueprint was fast:** Blueprint installs plugins via a direct PHP script (`addons.js`) that calls `Plugins::add()` + `Plugins::enable()` without going through the AdminPlugins controller. No `Cache::clear()`, no Forja calls, no curl timeouts.
**Fix:** Patch `Cache.php` in MEMFS during bootstrap to exclude `forja_*` files from `clear()`. The Forja cache files survive the clear and serve cached data immediately.
**Files:** `src/runtime/bootstrap.js` (Cache.php MEMFS patch)

#### 7. Navigation freeze after Edit pages — `parent.document.location`
**Root cause:** FacturaScripts' `Custom.js` (line 150) uses `parent.document.location = $(this).attr("data-href")` for clickable row navigation via the `.clickableRow` mousedown handler. Inside the playground iframe, `parent` is `remote.html` — not the FS page. Clicking a table row navigates `remote.html` away, destroying the entire playground. Chrome shows this as a silent freeze; Firefox may show `ErrnoError { errno: 23 }`.

**Why it was hard to find:** The bug only triggers with real mouse clicks on table rows (which fire the jQuery `.mousedown` handler). Programmatic navigation (address bar, Playwright `evaluate`) bypasses the handler entirely and works fine. The `.cancelClickable` class on `<a>` links inside rows prevents the link's own mousedown from bubbling — the ROW's mousedown does the actual navigation.

**Fix:** The SW injects `<script>try{Object.defineProperty(window,"parent",{get:()=>window})}catch(e){}</script>` into every HTML `<head>` via `rewriteHtmlDocument()`. This makes `parent === window`, matching native FS behavior (where `parent` IS `window`). The SW also rewrites `data-href` attributes alongside `href`/`src`/`action` so the scoped URLs are correct.

**Files:** `sw.js`

### Known limitations

#### Plugin operations take ~20s
`Plugins::enable()` calls `deploy(false, true)` which runs `initControllers()` on all 111 controllers. This is pure PHP execution in WASM — no external calls involved (verified: Forja cache returns in 1ms). The `php-worker.js` trace logging shows the exact timing: `[php] POST /AdminPlugins → 200 (20099ms)`. There is no playground-level fix for this; it would require changes in FacturaScripts itself (e.g., skipping `initControllers` during enable).

#### Page loads take ~5-15s
Normal WASM overhead for a complex PHP framework. Each request compiles Twig templates, loads dozens of PHP classes, and queries SQLite. OPcache file cache helps on subsequent requests for the same PHP files.

#### Real curl still makes network calls
Unlike the legacy PHP curl shim that intercepted ALL calls, the real curl extension in @php-wasm/web goes through Emscripten's networking layer. The JS `globalThis.fetch` blocker does NOT intercept these. We rely on pre-populating the Forja/Telemetry cache files so the HTTP callbacks are never called.

---

## Blueprint `settings` support

**Date:** 2026-05-31
**Context:** `blueprint-schema.json` declared a `settings` object but the runtime never applied it, so blueprints could not pre-configure FacturaScripts settings (e.g. email/SMTP for plugins like ScheduledMail). See issue #49.

### What changed

- `normalizeBlueprint()` now returns a sanitized `settings` object (`{ group: { key: value } }`): non-object groups, nested objects, arrays and null values are dropped; scalars are coerced to strings and booleans to `"1"`/`"0"`.
- `materializeBlueprintAddons()` applies `settings` after plugins and seed via a small PHP script (same payload-file pattern as the seed script) that calls `Tools::settingsSet(group, key, value)` + `Tools::settingsSave()`. The `settings` object is part of the materialization fingerprint, so edits re-apply.

### Why a PHP script and not the wizard

Settings are a per-blueprint concern (like `seed`), so they live in `addons.js` materialization (re-applied when the blueprint changes) rather than the one-shot install wizard.

**Files:** `src/shared/blueprint.js`, `src/runtime/addons.js`, `assets/blueprints/blueprint-schema.json`, `assets/blueprints/default.blueprint.json`, `docs/blueprint-json.md`, `tests/blueprint.test.mjs`

---

## Forja cache prepend regression (Dashboard crash)

**Date:** 2026-06-03
**Context:** Dashboard crashed on first load with `Uncaught TypeError: Cannot access offset of type string on string in Core/Internal/Forja.php:72` (via `Forja::getBuilds()` ← `Forja::canUpdateCore()`).

### Root cause

The "Forja HTTP timeouts" fix above documents pre-populating the Forja cache **both** at bootstrap **and** via the PHP prepend on every request. The prepend half was never actually present in `buildPhpPrepend()`. With outbound networking now real (tcpOverFetch + CORS proxy), `Forja::builds()` reached `facturascripts.com/DownloadBuild` through the proxy and `json()` decoded a value that was not the expected array-of-projects, so `$project['project']` was applied to a string and PHP fatally errored. Because the cache also expires after 3600s and is wiped by `Cache::clear()`, a bootstrap-only seed is not enough.

### Fix

`buildPhpPrepend()` now re-seeds `forja_builds.cache` and `forja_plugins.cache` with `serialize([])` (`a:0:{}`) in `MyFiles/Tmp/FileCache` before every request. `Cache::get()` returns `[]` immediately, so `Forja::builds()` never calls curl, `canUpdateCore()` stays `false`, and there is no malformed response to crash on. Running in the prepend means it survives `Cache::clear()` and the 3600s expiry. The playground cannot update its readonly core anyway, so an empty builds/plugin list is the correct offline behaviour.

**Files:** `src/runtime/bootstrap.js`, `tests/bootstrap-prepend.test.mjs`

## Exclusive scope ownership

Each scope has one active remote host, enforced by a native Web Lock before any
worker starts or persisted state is cleared. A duplicated tab or explicit
`?scope=` opened twice reports an ownership conflict; close the original owner
and explicitly reload the other tab, or use a fresh scope. Different scopes
remain independent. Web Locks are required; a missing or denied API fails closed.

`pagehide` terminates PHP before releasing ownership; BFCache restores reload the
remote host. Shell notifications are isolated by iframe generation, and HTTP
listening starts only after worker configuration. The Service Worker, response
UUIDs, persistence namespaces and safe crash-replay rules are unchanged. No POST
is queued or replayed on handover. Deployments must close old tabs and refresh
stale Service Worker caches because older code does not acquire the lock.
