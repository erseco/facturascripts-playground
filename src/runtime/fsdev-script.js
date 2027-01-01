import { FS_ROOT } from "./bootstrap-paths.js";

/**
 * PHP that finishes what a command that changed plugins leaves half done, or
 * null if `name` is not one of them. It is what the Plugins page of the site
 * does. In a new run: PHP keeps the classes and the pages of the plugins that
 * the command found.
 */
export function buildAfterPluginsScript(name) {
  if (!/^plugins?:(?:enable|disable)$/.test(name)) {
    return null;
  }
  // With several plugins at once, the menu keeps the pages of the first ones.
  const deploy = name.startsWith("plugins:")
    ? "(new \\FacturaScripts\\Core\\Base\\DataBase())->connect();\n\\FacturaScripts\\Core\\Plugins::deploy(true, true);"
    : "";
  return `<?php
define('FS_FOLDER', '${FS_ROOT}');
chdir(FS_FOLDER);
require_once FS_FOLDER . '/config.php';
require_once FS_FOLDER . '/vendor/autoload.php';
${deploy}
// It holds the fields of each model: those of a new plugin would not be saved.
\\FacturaScripts\\Core\\Cache::clear();
`;
}

/**
 * PHP that runs one fsdev command and exits with its code. fsdev and its own
 * vendor/ come in the core bundle (scripts/copy-fsdev.sh). `argv` starts with
 * the name of the program, as in PHP.
 */
export function buildFsdevScript(argv) {
  // As data: in a PHP string with double quotes, "$" in an argument would be
  // read as a variable, and "{${...}}" as code.
  const json = JSON.stringify(argv)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
  return `<?php
chdir('${FS_ROOT}');
require_once '${FS_ROOT}/config.php';
require_once '${FS_ROOT}/vendor/autoload.php';
require_once '${FS_ROOT}/fsdev/vendor/autoload.php';
$argv = json_decode('${json}', true);
exit(\\Elguitarraverde\\Fsdev\\ApplicationFactory::create()->run(
    new \\Symfony\\Component\\Console\\Input\\ArgvInput($argv)
));
`;
}
