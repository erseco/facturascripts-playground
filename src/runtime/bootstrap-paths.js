// FacturaScripts runs its MySQL engine; MySQL SQLite Bridge keeps the data in this SQLite file.
// Keep the ".sqlite" suffix: fs-persistence skips the journal next to it by name.
export const PLAYGROUND_DB_PATH =
  "/persist/mutable/db/facturascripts.mysql.sqlite";
// Used until the playground left FacturaScripts' SQLite engine. Only to delete it.
export const OLD_DB_PATH = "/persist/mutable/db/facturascripts.sqlite";
export const PLAYGROUND_CONFIG_PATH =
  "/persist/mutable/config/playground-state.json";
export const PLAYGROUND_PREPEND_PATH = "/internal/shared/auto_prepend_file.php";
export const FS_ROOT = "/www/facturascripts";
export const FS_MYFILES_PATH = `${FS_ROOT}/MyFiles`;
// Added to the bundle by scripts/build-facturascripts-bundle.sh.
export const MYSQLI_SHIM_PATH = `${FS_ROOT}/mysql-shim/mysqli.php`;
