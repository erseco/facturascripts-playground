import { FS_ROOT } from "./bootstrap-paths.js";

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
