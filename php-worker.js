import {
  isOpcacheEnabled,
  loadPlaygroundConfig,
} from "./src/shared/config.js";
import {
  parseFsdevCommandList,
  resolveFsdevCommand,
} from "./src/shared/fsdev-commands.js";
import {
  createPhpBridgeChannel,
  createShellChannel,
  escapeHtml,
  formatErrorDetail,
  formatErrorHtml,
} from "./src/shared/protocol.js";
import {
  bootstrapFacturaScripts,
  startCoreArchivePrefetch,
} from "./src/runtime/bootstrap.js";
import {
  buildAfterPluginsScript,
  buildFsdevScript,
} from "./src/runtime/fsdev-script.js";
import { createPhpRuntime } from "./src/runtime/php-loader.js";
import { fetchManifest } from "./src/runtime/manifest.js";
import {
  bootAfterUnreplayedCrash,
  isEmscriptenNetworkError,
  isFatalWasmError,
  isSafeToReplay,
  createSnapshotManager,
  requestPathname,
} from "./src/runtime/crash-recovery.js";

const workerUrl = new URL(self.location.href);
let scopeId = workerUrl.searchParams.get("scope");
let runtimeId = workerUrl.searchParams.get("runtime");
let coreVersion = workerUrl.searchParams.get("core") || "";
let opcacheParam = workerUrl.searchParams.get("opcache") || null;

let instanceId = workerUrl.searchParams.get("instance");
let bridgeChannel = null;
let runtimeStatePromise = null;
let requestQueue = Promise.resolve();
// Synchronous handle to the fully-booted runtime, used by the static fast-path
// (null until bootstrap completes and again after a runtime rotation).
let readyState = null;
let activeBlueprint = null;
let forceCleanBoot = false;

const MAX_REACTIVE_RESTARTS = 20;
const MIN_REQUESTS_BEFORE_RESTART = 10;
const RUNTIME_HIGH_WATERMARK_REQUESTS = 1500;
// The console command that waits or runs: { id, cancelled }.
let activeFsdev = null;
let requestCount = 0;
// Commands that ended since the last restart. Apart from the pages, which have
// a warning at an exact count.
let fsdevCount = 0;
let reactiveRestartCount = 0;

let snapshot = null;

function postShell(message) {
  const channel = new BroadcastChannel(createShellChannel(scopeId, instanceId));
  channel.postMessage(message);
  channel.close();
}

snapshot = createSnapshotManager({ postShell });

function respond(payload) {
  bridgeChannel.postMessage(payload);
}

function serializeResponse(response) {
  return response.arrayBuffer().then((body) => ({
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers.entries()),
    body,
  }));
}

function deserializeRequest(requestLike) {
  const init = {
    method: requestLike.method,
    headers: requestLike.headers,
  };

  if (!["GET", "HEAD"].includes(requestLike.method) && requestLike.body) {
    init.body = requestLike.body;
  }

  return new Request(requestLike.url, init);
}

function buildLoadingResponse(message, status = 503) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>FacturaScripts S Playground</title><body><pre>${escapeHtml(message)}</pre></body>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}

/**
 * Rotate the runtime after a fatal crash, unless a guard declines it. `force`
 * skips the minimum of requests: a command that the user typed does not run
 * again by itself, so it cannot start a loop.
 *
 * @returns {string|null} null when restarted, otherwise why it was declined.
 */
function resetRuntime(reason, force = false) {
  let declined = null;
  if (reactiveRestartCount >= MAX_REACTIVE_RESTARTS) {
    declined = `Runtime restart limit reached (${reactiveRestartCount}/${MAX_REACTIVE_RESTARTS}).`;
  } else if (
    !force &&
    requestCount + fsdevCount < MIN_REQUESTS_BEFORE_RESTART
  ) {
    declined = `Runtime not restarted: it crashed after only ${requestCount} requests (minimum ${MIN_REQUESTS_BEFORE_RESTART}), likely a fundamental bug.`;
  }
  if (declined) {
    postShell({
      kind: "error",
      detail: `[runtime] ${declined} Reason: ${reason}`,
    });
    return declined;
  }

  reactiveRestartCount += 1;
  requestCount = 0;
  fsdevCount = 0;
  runtimeStatePromise = null;
  readyState = null;

  postShell({
    kind: "progress",
    title: "Runtime rotation",
    detail: `[runtime] restart (${reactiveRestartCount}/${MAX_REACTIVE_RESTARTS}): ${reason}`,
    progress: 0.01,
  });

  return null;
}

// Save what can be saved of a crashed runtime and drop it. Returns what
// resetRuntime() does.
async function rotateAfterCrash(error, force) {
  try {
    const currentState = await runtimeStatePromise;
    if (currentState?.php?._php) {
      await snapshot.hydrate(currentState.php);
    }
  } catch (hydrateErr) {
    postShell({
      kind: "error",
      detail: `[runtime] snapshot hydration failed: ${hydrateErr.message}`,
    });
  }
  return resetRuntime(`fatal WASM error: ${error.message}`, force);
}

async function getRuntimeState() {
  if (runtimeStatePromise) {
    return runtimeStatePromise;
  }

  const bootPromise = (async () => {
    const config = await loadPlaygroundConfig();
    const runtime =
      config.runtimes.find((entry) => entry.id === runtimeId) ||
      config.runtimes[0];

    // Monotonic progress: the parallel core download and the bootstrap steps
    // interleave, so clamp the reported progress so the bar never goes backward.
    let maxProgress = 0;
    const publishProgress = (title, detail, progress) => {
      if (typeof progress === "number") {
        maxProgress = Math.max(maxProgress, progress);
      }
      postShell({ kind: "progress", title, detail, progress: maxProgress });
    };

    publishProgress(
      "Loading FacturaScripts manifest",
      `Resolving FacturaScripts ${coreVersion || "latest"}.`,
      0.08,
    );
    const coreManifest = await fetchManifest(coreVersion);
    const coreIdentity =
      coreManifest.bundle?.sha256 ||
      coreManifest.release ||
      coreVersion ||
      "latest";
    const php = createPhpRuntime(runtime, {
      appBaseUrl:
        typeof __APP_ROOT__ !== "undefined"
          ? __APP_ROOT__
          : new URL("./", self.location.href).toString(),
      coreIdentity,
      phpVersion: runtime.phpVersion || runtime.phpVersionLabel,
      scopeId,
      forceCleanBoot,
      phpCorsProxyUrl: config.phpCorsProxyUrl || null,
      opcache: isOpcacheEnabled(opcacheParam, config),
    });

    // Parallel boot: start downloading the readonly-core manifest + bundle now
    // so the fetch overlaps the WASM runtime compile in php.refresh().
    const corePrefetch = startCoreArchivePrefetch({
      coreVersion,
      manifest: coreManifest,
      onProgress: (p) => {
        if (p?.ratio !== undefined) {
          publishProgress(
            "Downloading FacturaScripts core",
            `Downloading FacturaScripts core: ${Math.round(p.ratio * 100)}%`,
            0.3 + p.ratio * 0.15,
          );
        }
      },
    });
    // Keep a handler attached so a prefetch failure during refresh doesn't raise
    // an unhandledrejection; the real error still surfaces where it is awaited.
    corePrefetch.catch(() => {});

    publishProgress(
      "Refreshing PHP runtime",
      `Booting ${runtime.label}.`,
      0.12,
    );

    await php.refresh();

    // Restore saved snapshot if recovering from a crash
    if (snapshot.hasPendingRestore) {
      const restoreResult = await snapshot.restore(php);
      if (restoreResult?.restored) {
        postShell({
          kind: "trace",
          detail: "[snapshot] restored state onto fresh runtime",
        });
      }
    }

    const publish = (detail, progress) => {
      publishProgress("Bootstrapping FacturaScripts", detail, progress);
    };

    const bootstrapState = await bootstrapFacturaScripts({
      config,
      blueprint: activeBlueprint,
      clean: forceCleanBoot,
      coreVersion,
      corePrefetch,
      php,
      publish,
      runtimeId,
    });

    // The clean boot is done. A crash-recovery boot must keep the journal and
    // the state it restores, so only a failed clean boot is retried as clean.
    forceCleanBoot = false;

    postShell({
      kind: "ready",
      bootstrapped: true,
      detail: `FacturaScripts bootstrapped for ${runtime.label}.`,
      path:
        bootstrapState.readyPath ||
        activeBlueprint?.landingPage ||
        config.landingPath,
    });

    // Expose the booted runtime to the static fast-path now that it can serve.
    readyState = { php };
    return readyState;
  })();

  // Never cache a failed boot, whichever step failed: the next request retries.
  // Only clear it if no restart has replaced it in the meantime.
  runtimeStatePromise = bootPromise;
  bootPromise.catch(() => {
    if (runtimeStatePromise === bootPromise) {
      runtimeStatePromise = null;
    }
  });

  return bootPromise;
}

async function executePhpRequest(state, serializedRequest) {
  return state.php.request(deserializeRequest(serializedRequest));
}

async function respondError(id, message, status) {
  const response = buildLoadingResponse(message, status);
  respond({
    kind: "http-response",
    id,
    response: await serializeResponse(response),
  });
}


/**
 * Serve an existing static asset straight from MEMFS, bypassing the serialized
 * request queue so a slow page render doesn't hold up its own CSS/JS/images.
 * Only kicks in for GET once the runtime is fully booted; returns false (and
 * does not respond) for anything that should go through the PHP pipeline, so
 * the caller falls back to the queue.
 */
function tryServeStaticFastPath(data) {
  if (!readyState || (data.request?.method || "GET") !== "GET") {
    return false;
  }

  let pathname;
  try {
    pathname = new URL(data.request.url).pathname;
  } catch {
    return false;
  }

  let response;
  try {
    response = readyState.php.serveStatic(pathname);
  } catch {
    return false;
  }
  if (!response) {
    return false;
  }

  serializeResponse(response)
    .then((serialized) => {
      respond({ kind: "http-response", id: data.id, response: serialized });
    })
    .catch(async () => {
      await respondError(data.id, "Static fast-path failed.", 500);
    });
  return true;
}

function installBridgeListener() {
  bridgeChannel.addEventListener("message", (event) => {
    const data = event.data;

    if (data?.kind !== "http-request") {
      return;
    }

    if (tryServeStaticFastPath(data)) {
      return;
    }

    requestQueue = requestQueue.then(async () => {
      const isRetry = Boolean(data._retried);

      try {
        requestCount += 1;
        if (requestCount === RUNTIME_HIGH_WATERMARK_REQUESTS) {
          postShell({
            kind: "trace",
            detail:
              `[perf] Request count reached ${RUNTIME_HIGH_WATERMARK_REQUESTS}. ` +
              "A manual Reset Playground may help release accumulated runtime memory.",
          });
        }
        const state = await getRuntimeState();
        const response = await executePhpRequest(state, data.request);
        respond({
          kind: "http-response",
          id: data.id,
          response: await serializeResponse(response),
        });
      } catch (error) {
        // Errno 23 (EHOSTUNREACH): outbound curl calls in WASM cannot
        // reach the host on Firefox/Safari.  Notify the shell so it can
        // show a user-friendly warning.
        if (isEmscriptenNetworkError(error)) {
          const pagePath = requestPathname(data.request);
          postShell({
            kind: "wasm-network-error",
            detail: `Page "${pagePath}" failed — a network call could not complete in this browser's WebAssembly runtime.`,
            path: pagePath,
          });
        }

        if (!isFatalWasmError(error)) {
          const detail = formatErrorDetail(error);
          await respondError(data.id, detail, 500);
          postShell({
            kind: "error",
            detail,
            path: requestPathname(data.request),
          });
          return;
        }

        // --- Fatal WASM error path ---
        const declined = await rotateAfterCrash(error);
        const didReset = declined === null;
        const canReplay = isSafeToReplay(data.request);

        if (isRetry || !canReplay || !didReset) {
          const detail = formatErrorDetail(error);
          const status = didReset || isRetry ? 503 : 500;
          const message = isRetry
            ? `Runtime crashed again on retry. Manual reload required.\n\n${detail}`
            : !canReplay
              ? `Runtime restarting after crash. Non-idempotent request was not retried.\n\n${detail}`
              : `${declined}\n\n${detail}`;
          await respondError(data.id, message, status);
          await bootAfterUnreplayedCrash({
            didReset,
            isRetry,
            canReplay,
            boot: getRuntimeState,
            onError: (recoveryError) =>
              postShell({
                kind: "error",
                detail: `Runtime recovery failed: ${formatErrorDetail(recoveryError)}`,
              }),
          });
          return;
        }

        // Automatic retry on fresh runtime
        postShell({
          kind: "progress",
          title: "Crash recovery",
          detail: "[runtime] replaying request on fresh runtime…",
          progress: 0.02,
        });

        try {
          const freshState = await getRuntimeState();
          const retryResponse = await executePhpRequest(
            freshState,
            data.request,
          );
          respond({
            kind: "http-response",
            id: data.id,
            response: await serializeResponse(retryResponse),
          });
        } catch (retryError) {
          if (isFatalWasmError(retryError)) {
            resetRuntime(`fatal WASM error on retry: ${retryError.message}`);
          }
          const detail = formatErrorDetail(retryError);
          await respondError(
            data.id,
            `Runtime crashed again on retry. Manual reload required.\n\n${detail}`,
            503,
          );
        }
      }
    }).catch((error) => {
      // Keep the queue usable: if the error path above throws, a rejected
      // requestQueue would silently skip every later request.
      postShell({
        kind: "error",
        detail: `[worker] request handler failed: ${error?.message || error}`,
      });
    });
  });
}

async function capturePhpInfo() {
  try {
    const state = await getRuntimeState();
    const response = await state.php.run(
      "<?php ob_start(); phpinfo(); echo ob_get_clean();",
    );
    postShell({
      kind: "phpinfo",
      detail: "Captured PHP runtime diagnostics.",
      html: response.text || "",
    });
  } catch (error) {
    postShell({
      kind: "phpinfo",
      detail: `Failed to capture PHP info: ${formatErrorDetail(error)}`,
      html: formatErrorHtml(error),
    });
  }
}

// The shell asks for this before swapping the runtime iframe to toggle OPcache.
// The journal flush is debounced (fs-persistence FLUSH_DELAY_MS); a restart
// before it lands would drop the last batch of /persist writes.
async function flushPersistenceForShell() {
  let detail = "Persistence journal flushed.";
  try {
    const state = await getRuntimeState();
    await state.php.flushPersistence();
  } catch (error) {
    detail = `Persistence flush failed: ${formatErrorDetail(error)}`;
  }
  postShell({ kind: "persistence-flushed", detail });
}

// Run a line typed in the console and answer once with "fsdev-result". Nothing
// here may log the command or its output: they can contain private data.
async function runFsdev({ id, command }) {
  const reply = (result) =>
    postShell({
      kind: "fsdev-result",
      id,
      stdout: "",
      stderr: "",
      exitCode: null,
      blocked: false,
      changed: false,
      durationMs: 0,
      ...result,
    });

  const resolved = resolveFsdevCommand(command);
  if (resolved.result) {
    reply(resolved.result);
    return;
  }
  if (activeFsdev) {
    reply({ stderr: "Another command is still running." });
    return;
  }

  const finish = (result) => {
    // Already answered: it was cancelled.
    if (activeFsdev !== job) {
      return;
    }
    activeFsdev = null;
    reply(result);
  };
  const job = { id, finish };
  activeFsdev = job;
  await enqueueFsdev(async () => {
    const { php } = await getConsoleRuntimeState();
    // The shell gives up on a command when the runtime restarts before it.
    if (activeFsdev !== job) {
      return;
    }
    const startedAt = performance.now();
    const result = await executeFsdev(php, resolved.argv);
    const after = buildAfterPluginsScript(resolved.argv[1]);
    if (after) {
      const { stderr, exitCode } = await executeScript(php, after);
      if (result.exitCode === 0 && exitCode !== 0) {
        result.stderr += `\n${stderr}`;
        result.exitCode = exitCode;
      }
    }
    const changed = resolved.access === "write" && result.exitCode === 0;
    finish({
      ...result,
      changed,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }, finish);
}

async function listFsdevCommands() {
  await enqueueFsdev(async () => {
    const { php } = await getConsoleRuntimeState();
    await postFsdevCommands(php);
  });
}

// The progress of a boot locks the shell until "ready" or "error", and only the
// requests of a page report their errors.
async function getConsoleRuntimeState() {
  try {
    return await getRuntimeState();
  } catch (error) {
    postShell({ kind: "error", detail: formatErrorDetail(error) });
    throw error;
  }
}

// Take a turn in the request queue, so that no page runs at the same time. A
// failure must not break the queue, and a crash starts a new runtime. Without
// `onError` it is the list, which the shell asks for after every start.
function enqueueFsdev(task, onError) {
  const turn = requestQueue.then(async () => {
    try {
      await task();
    } catch (error) {
      onError?.({
        stderr: `The command could not run: ${error?.message || error}`,
      });
      if (
        isFatalWasmError(error) &&
        (await rotateAfterCrash(error, Boolean(onError))) === null
      ) {
        await getRuntimeState();
      }
    }
  });
  requestQueue = turn.catch((error) => {
    postShell({
      kind: "error",
      detail: `Runtime recovery failed: ${formatErrorDetail(error)}`,
    });
  });
  return requestQueue;
}

function executeFsdev(php, argv) {
  return executeScript(php, buildFsdevScript(argv));
}

async function executeScript(php, script) {
  let response;
  try {
    response = await php.run(script);
  } catch (error) {
    // php.run() also throws when the exit code is not 0.
    if (!error?.response) {
      throw error;
    }
    response = error.response;
  }
  fsdevCount += 1;
  return {
    stdout: response.text || "",
    stderr: response.errors || "",
    exitCode: response.exitCode ?? 0,
  };
}

async function postFsdevCommands(php) {
  const { argv } = resolveFsdevCommand("list --format=json");
  const { stdout } = await executeFsdev(php, argv);
  postShell({ kind: "fsdev-commands", commands: parseFsdevCommandList(stdout) });
}

function installMessageListener() {
  self.addEventListener("message", (event) => {
    const data = event.data;

    if (data?.kind === "capture-phpinfo") {
      void capturePhpInfo();
      return;
    }

    if (data?.kind === "flush-persistence") {
      void flushPersistenceForShell();
      return;
    }

    if (data?.kind === "run-fsdev") {
      void runFsdev(data);
      return;
    }

    if (data?.kind === "cancel-fsdev") {
      if (activeFsdev?.id === data.id) {
        activeFsdev.finish({ stderr: "Cancelled." });
      }
      return;
    }

    if (data?.kind === "list-fsdev") {
      void listFsdevCommands();
      return;
    }

    if (data?.kind !== "configure-blueprint") {
      return;
    }

    const params = event.data.runtimeParams;
    if (params) {
      scopeId = params.scopeId;
      runtimeId = params.runtimeId;
      instanceId = params.instanceId;
      coreVersion = params.coreVersion || "";
      opcacheParam = params.opcacheParam || null;
    }
    bridgeChannel?.close();
    bridgeChannel = new BroadcastChannel(createPhpBridgeChannel(scopeId));
    installBridgeListener();

    activeBlueprint = data.blueprint || null;
    forceCleanBoot = data.clean === true;

    self.postMessage({
      kind: "worker-ready",
      scopeId,
      runtimeId,
    });
  });
}

try {
  // HTTP must wait for the owning host to configure this worker.
  installMessageListener();
} catch (error) {
  self.postMessage({
    kind: "worker-startup-error",
    scopeId,
    runtimeId,
    detail: formatErrorDetail(error),
  });
  throw error;
}
