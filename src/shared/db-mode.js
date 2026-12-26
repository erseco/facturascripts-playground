// Database modes of the runtime. The default is FacturaScripts' SQLite engine.
// `?db=mysql` (experimental) runs its unmodified MySQL engine instead: the
// statements go through the mysql-shim library bundled in the core, which
// answers them on a SQLite file of its own.

export const SQLITE_DB_PATH = "/persist/mutable/db/facturascripts.sqlite";
// Keep the ".sqlite" suffix: fs-persistence skips the journal next to it by name.
export const MYSQL_DB_PATH = "/persist/mutable/db/facturascripts.mysql.sqlite";

/**
 * "mysql" or null (the default mode) for a `?db=` value. Null adds nothing to
 * URLs or keys, and an unknown value never selects a half-configured database.
 */
export function resolveDbMode(param) {
  return String(param ?? "")
    .trim()
    .toLowerCase() === "mysql"
    ? "mysql"
    : null;
}

export function dbPathForMode(dbMode) {
  return resolveDbMode(dbMode) ? MYSQL_DB_PATH : SQLITE_DB_PATH;
}
