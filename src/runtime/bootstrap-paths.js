import { SQLITE_DB_PATH } from "../shared/db-mode.js";

// Database of the default mode; dbPathForMode() resolves the active one.
export const PLAYGROUND_DB_PATH = SQLITE_DB_PATH;
export const PLAYGROUND_CONFIG_PATH =
  "/persist/mutable/config/playground-state.json";
export const PLAYGROUND_PREPEND_PATH = "/internal/shared/auto_prepend_file.php";
export const FS_ROOT = "/www/facturascripts";
export const FS_MYFILES_PATH = `${FS_ROOT}/MyFiles`;
// Added to the bundle by scripts/build-facturascripts-bundle.sh.
export const MYSQLI_SHIM_PATH = `${FS_ROOT}/mysql-shim/mysqli.php`;
