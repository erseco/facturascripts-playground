import { resolveBootstrapArchive } from "../../lib/facturascripts-loader.js";
import {
  buildEffectivePlaygroundConfig,
  normalizeBlueprint,
} from "../shared/config.js";
import { materializeBlueprintAddons } from "./addons.js";
import {
  FS_ROOT,
  OLD_DB_PATH,
  PLAYGROUND_CONFIG_PATH,
  PLAYGROUND_DB_PATH,
  PLAYGROUND_PREPEND_PATH,
} from "./bootstrap-paths.js";
import { buildManifestState, fetchManifest } from "./manifest.js";
import { buildPhpPrepend } from "./php-prepend.js";
import { mountReadonlyCore } from "./vfs.js";
import { buildWizardScript } from "./wizard-script.js";

export {
  buildPhpPrepend,
  buildWizardScript,
  FS_ROOT,
  PLAYGROUND_CONFIG_PATH,
  PLAYGROUND_DB_PATH,
  PLAYGROUND_PREPEND_PATH,
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The mysqli class of MySQL SQLite Bridge takes the SQLite file as
// the host. Charset and collation are the ones the FacturaScripts installer
// writes for a new MySQL database.
function buildConfigPhp(config) {
  return `<?php
defined('FS_ROUTE') || define('FS_ROUTE', '');
defined('FS_FOLDER') || define('FS_FOLDER', '${FS_ROOT}');
define('FS_DB_TYPE', 'mysql');
define('FS_DB_HOST', '${PLAYGROUND_DB_PATH}');
define('FS_DB_NAME', 'facturascripts');
define('FS_MYSQL_CHARSET', 'utf8mb4');
define('FS_MYSQL_COLLATE', 'utf8mb4_unicode_520_ci');
define('FS_DB_PORT', 0);
define('FS_DB_USER', '');
define('FS_DB_PASS', '');
define('FS_DB_FOREIGN_KEYS', true);
define('FS_DB_TYPE_CHECK', true);
define('FS_SESSION_TIMEOUT', 86400); // 24 hours
define('FS_DISABLE_ADDONS_UPDATE', true);
define('FS_DISABLE_CORE_UPDATE', true);
define('FS_LANG', '${config.locale || "es_ES"}');
define('FS_DEBUG', false);
define('FS_DISABLE_ADD_PLUGINS', false);
define('FS_DISABLE_RM_PLUGINS', false);
`;
}

function buildInstallScript() {
  return `<?php
error_reporting(E_ALL);
ini_set('display_errors', '1');
require_once '${FS_ROOT}/config.php';
require_once '${FS_ROOT}/vendor/autoload.php';
use FacturaScripts\\Core\\Base\\DataBase;
use FacturaScripts\\Core\\Plugins;
if (filesize(FS_DB_HOST) > 0) {
    try {
        MysqlSqliteBridge\\Engine::open(FS_DB_HOST, ['database' => FS_DB_NAME] + mysqli::$options)
            ->migrateCollations(atomic: true);
    } catch (MysqlSqliteBridge\\QueryException $e) {
        echo "COLLATIONS_" . $e->errno . " ";
    }
}
$db = new DataBase();
$db->connect();
Plugins::deploy(true, true);
echo "INSTALL_OK";
`;
}

// buildWizardScript lives in ./wizard-script.js and is re-exported above.

async function ensureDir(php, dirPath) {
  const segments = dirPath.split("/").filter(Boolean);
  let current = "";
  for (const segment of segments) {
    current = `${current}/${segment}`;
    const about = await php.analyzePath(current);
    if (!about?.exists) {
      try {
        await php.mkdir(current);
      } catch {}
    }
  }
}

async function writePlaygroundState(php, state) {
  await php.writeFile(
    PLAYGROUND_CONFIG_PATH,
    encoder.encode(JSON.stringify(state, null, 2)),
  );
}

async function readPlaygroundState(php) {
  const about = await php.analyzePath(PLAYGROUND_CONFIG_PATH);
  if (!about?.exists) return null;
  const raw = await php.readFile(PLAYGROUND_CONFIG_PATH);
  return JSON.parse(decoder.decode(raw));
}

function buildAutologinScript(username) {
  return `<?php
ob_start();
error_reporting(0);
require_once '${FS_ROOT}/config.php';
require_once '${FS_ROOT}/vendor/autoload.php';
use FacturaScripts\\Core\\Model\\User;
ob_clean();
header('Content-Type: application/json');

$user = new User();
if (!$user->loadFromCode('${username}')) {
    echo json_encode(['ok' => false, 'error' => 'user not found']);
    exit;
}
$user->newLogkey('127.0.0.1', 'playground');
$logkey = $user->logkey;
$nick = $user->nick;

if (!$user->save()) {
    echo json_encode(['ok' => false, 'error' => 'user save failed']);
    exit;
}

setcookie('fsNick', $nick, 0, '/');
setcookie('fsLogkey', $logkey, 0, '/');
echo json_encode(['ok' => true, 'nick' => $nick, 'logkey' => $logkey]);
`;
}

async function initAllModels(php) {
  const scriptPath = `${FS_ROOT}/_playground_init_models.php`;
  const script = `<?php
error_reporting(E_ALL);
ini_set('display_errors', '1');
require_once '${FS_ROOT}/config.php';
require_once '${FS_ROOT}/vendor/autoload.php';
use FacturaScripts\\Core\\Tools;

header('Content-Type: application/json');
$modelsFolder = Tools::folder('Dinamic', 'Model');
$loaded = 0;
foreach (Tools::folderScan($modelsFolder) as $fileName) {
    if ('.php' !== substr($fileName, -4)) { continue; }
    $className = 'FacturaScripts\\\\Dinamic\\\\Model\\\\' . substr($fileName, 0, -4);
    try { new $className(); $loaded++; } catch (\\Throwable $e) {}
}
echo json_encode(['ok' => true, 'models' => $loaded]);
`;
  await php.writeFile(scriptPath, encoder.encode(script));
  const response = await php.request(
    new Request("http://localhost/_playground_init_models.php"),
  );
  await response.text();
  try {
    await php.unlink(scriptPath);
  } catch {}
}

// Runs a PHP script via php.request() so wrapPhpInstance captures the
// Set-Cookie headers in its internal cookie jar. All subsequent PHP requests
// from the iframe (via SW→PHP bridge) will have HTTP_COOKIE injected.
async function performAutologin(php, config, publish) {
  publish("Signing in admin user automatically.", 0.85);
  const scriptPath = `${FS_ROOT}/_playground_autologin.php`;
  await php.writeFile(
    scriptPath,
    encoder.encode(buildAutologinScript(config.admin.username)),
  );
  const response = await php.request(
    new Request("http://localhost/_playground_autologin.php"),
  );
  const text = await response.text();
  try {
    await php.unlink(scriptPath);
  } catch {}
  try {
    const result = JSON.parse(text);
    if (!result.ok) {
      return { ok: false, warning: `Autologin failed: ${result.error}` };
    }
    // Directly inject into the wrapPhpInstance cookie jar as a reliable
    // fallback alongside PHP's setcookie() Set-Cookie response headers.
    if (result.nick && result.logkey && php.setCookie) {
      php.setCookie("fsNick", result.nick);
      php.setCookie("fsLogkey", result.logkey);
    }
    return { ok: true };
  } catch (_err) {
    return {
      ok: false,
      warning: `Autologin script returned unexpected output: ${text.substring(0, 200)}`,
    };
  }
}

/**
 * Start downloading the readonly-core manifest + bundle right away so the fetch
 * overlaps the WASM runtime compile in php.refresh() (parallel boot). Resolves
 * to { manifest, bytes }, consumed by bootstrapFacturaScripts once the live
 * runtime can extract it. The bundle is Cache-API backed, so a failed or
 * duplicated fetch is cheap.
 */
export function startCoreArchivePrefetch({
  coreVersion = "",
  manifest = null,
  onProgress,
} = {}) {
  return Promise.resolve(manifest ?? fetchManifest(coreVersion)).then(
    (resolvedManifest) =>
      resolveBootstrapArchive({ manifest: resolvedManifest }, onProgress),
  );
}

export async function bootstrapFacturaScripts({
  config: rawConfig,
  blueprint: rawBlueprint,
  clean,
  coreVersion = "",
  corePrefetch = null,
  php,
  publish,
  runtimeId,
}) {
  const blueprint = rawBlueprint
    ? normalizeBlueprint(rawBlueprint, rawConfig)
    : normalizeBlueprint({}, rawConfig);
  const config = buildEffectivePlaygroundConfig(rawConfig, blueprint);

  publish("Loading FacturaScripts manifest.", 0.2);
  // Reuse the manifest + core bytes prefetched in parallel with php.refresh()
  // when available; otherwise fetch lazily.
  const prefetched = corePrefetch ? await corePrefetch : null;
  const manifest = prefetched?.manifest ?? (await fetchManifest(coreVersion));
  const manifestState = buildManifestState(
    manifest,
    runtimeId,
    rawConfig.bundleVersion,
  );

  const existingState = await readPlaygroundState(php);
  const manifestVersion = `${manifestState.release || ""}:${manifestState.sha256 || ""}`;
  // Repacking the same release with a new bridge changes the archive hash.
  const installedVersion = existingState?.manifestVersion;
  const versionMatch =
    installedVersion === manifestVersion ||
    (manifestState.release &&
      typeof installedVersion === "string" &&
      installedVersion.startsWith(`${manifestState.release}:`) &&
      (await php.analyzePath(PLAYGROUND_DB_PATH))?.exists);
  const skipInstall = versionMatch && !clean;

  if (
    !skipInstall &&
    (clean ||
      (existingState && !versionMatch && rawConfig.resetOnVersionMismatch))
  ) {
    publish("Cleaning previous state.", 0.22);
    for (const path of [
      PLAYGROUND_DB_PATH,
      OLD_DB_PATH,
      PLAYGROUND_CONFIG_PATH,
    ]) {
      const about = await php.analyzePath(path);
      if (about?.exists) {
        try {
          await php.unlink(path);
        } catch {}
      }
    }
  }

  publish("Mounting FacturaScripts readonly core.", 0.25);
  await mountReadonlyCore(php, manifest, {
    root: FS_ROOT,
    publish,
    bytes: prefetched?.bytes ?? null,
  });

  publish("Creating mutable directory layout.", 0.4);
  const mutableDirs = [
    "/persist/mutable/db",
    "/persist/mutable/config",
    "/persist/mutable/session",
    `${FS_ROOT}/MyFiles`,
    `${FS_ROOT}/MyFiles/Log`,
    `${FS_ROOT}/MyFiles/Tmp`,
    `${FS_ROOT}/MyFiles/Tmp/FileCache`,
    `${FS_ROOT}/Dinamic`,
    `${FS_ROOT}/Dinamic/Assets`,
    `${FS_ROOT}/Dinamic/Assets/CSS`,
    `${FS_ROOT}/Dinamic/Assets/JS`,
    `${FS_ROOT}/Dinamic/Assets/Images`,
    `${FS_ROOT}/Dinamic/Controller`,
    `${FS_ROOT}/Dinamic/Lib`,
    `${FS_ROOT}/Dinamic/Model`,
    `${FS_ROOT}/Dinamic/Table`,
    `${FS_ROOT}/Dinamic/View`,
    `${FS_ROOT}/Dinamic/XMLView`,
    `${FS_ROOT}/Plugins`,
  ];
  for (const dir of mutableDirs) {
    await ensureDir(php, dir);
  }

  publish("Writing config.php.", 0.45);
  await php.writeFile(
    `${FS_ROOT}/config.php`,
    encoder.encode(buildConfigPhp(config)),
  );

  publish("Writing PHP prepend file.", 0.48);
  await php.writeFile(
    PLAYGROUND_PREPEND_PATH,
    encoder.encode(buildPhpPrepend()),
  );

  const phpIniContent = [
    `auto_prepend_file = ${PLAYGROUND_PREPEND_PATH}`,
    `session.save_path = /persist/mutable/session`,
    `date.timezone = ${config.timezone}`,
    `memory_limit = 256M`,
    `max_execution_time = 0`,
    `display_errors = ${config.debug?.enabled ? "On" : "Off"}`,
    `error_reporting = E_ALL`,
    `opcache.enable = 1`,
    `opcache.jit = 0`,
    `opcache.file_cache = /internal/shared/opcache`,
    `opcache.file_cache_only = 1`,
    `opcache.max_accelerated_files = 10000`,
    `opcache.memory_consumption = 96`,
    `opcache.interned_strings_buffer = 16`,
    `opcache.validate_timestamps = 0`,
    `opcache.file_cache_consistency_checks = 0`,
    "",
  ].join("\n");
  await php.writeFile("/php.ini", encoder.encode(phpIniContent));

  publish("Running FacturaScripts deploy (compiling views and assets).", 0.55);
  const installScriptPath = `${FS_ROOT}/_playground_install.php`;
  await php.writeFile(installScriptPath, encoder.encode(buildInstallScript()));
  const installResponse = await php.request(
    new Request("http://localhost/_playground_install.php"),
  );
  const installText = await installResponse.text();
  try {
    await php.unlink(installScriptPath);
  } catch {}
  if (!installText.includes("INSTALL_OK")) {
    throw new Error(`FacturaScripts deploy failed:\n${installText}`);
  }

  if (installText.includes("COLLATIONS_")) {
    publish(
      installText.includes("COLLATIONS_1062")
        ? "[warning] Two keys would be duplicates under MySQL text comparison. Both were kept. Edit one of the duplicate values and reload to retry."
        : "[warning] Could not update text comparisons. Existing tables kept their original settings.",
      0.6,
    );
  }

  if (!skipInstall) {
    publish("Triggering first-run setup.", 0.65);
    const firstRunResponse = await php.request(
      new Request("http://localhost/"),
    );
    const firstRunStatus = firstRunResponse.status;
    if (firstRunStatus >= 500) {
      const body = await firstRunResponse.text();
      throw new Error(`First-run request returned ${firstRunStatus}:\n${body}`);
    }

    publish("Initializing company, taxes, and base data.", 0.72);
    const wizardScriptPath = `${FS_ROOT}/_playground_wizard.php`;
    await php.writeFile(
      wizardScriptPath,
      encoder.encode(buildWizardScript(config)),
    );
    const wizardResponse = await php.request(
      new Request("http://localhost/_playground_wizard.php"),
    );
    const wizardText = await wizardResponse.text();
    try {
      await php.unlink(wizardScriptPath);
    } catch {}

    try {
      const wizardResult = JSON.parse(wizardText);
      if (!wizardResult.ok) {
        throw new Error(`Wizard initialization failed: ${wizardText}`);
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new Error(
          `Wizard script returned unexpected output:\n${wizardText.substring(0, 500)}`,
        );
      }
      throw err;
    }

    publish("Saving playground state.", 0.85);
    await writePlaygroundState(php, {
      manifestVersion,
      runtimeId,
      installedAt: new Date().toISOString(),
      admin: { username: config.admin.username },
    });
  } else {
    publish(
      "Persistent database matches current version. Skipping table creation.",
      0.7,
    );
  }

  await materializeBlueprintAddons({
    php,
    blueprint,
    fsRoot: FS_ROOT,
    publish,
    config,
    // Keep the installed site's blueprint key so edits survive a rebuild.
    manifestVersion: skipInstall ? installedVersion : manifestVersion,
  });

  publish("Verifying all database tables.", 0.88);
  await initAllModels(php);

  const readyPath = blueprint.landingPage || config.landingPath || "/";

  if (config.autologin) {
    const autologin = await performAutologin(php, config, publish);
    if (autologin.ok) {
      publish("Autologin successful.", 0.9);
    } else if (autologin.warning) {
      publish(`[warning] ${autologin.warning}`, 0.92);
    }
  }

  publish("FacturaScripts is ready.", 0.95);
  return { readyPath };
}
