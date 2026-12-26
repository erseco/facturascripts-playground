#!/bin/sh
# Install the MySQL-dialect-on-SQLite library of the experimental ?db=mysql mode.
#
# The library is https://github.com/erseco/mysql-shim. It is taken from a pinned
# commit, and its own bin/build-dist.sh adds the WordPress translator (pinned and
# checksum verified).
#
# Usage: scripts/fetch-mysql-shim.sh <target directory>
#
# Environment:
#   MYSQL_SHIM_DIR  Local mysql-shim checkout to use instead of the pinned commit.

set -eu

# Full id of a commit on that repository's main branch.
# v0.1.0
MYSQL_SHIM_REF="88a8a60b809043b2728b8a35ce290309f7433db2"

TARGET=${1:?Usage: $0 <target directory>}
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
CACHE_DIR="$REPO_DIR/.cache/mysql-shim"
LIBRARY_DIR=${MYSQL_SHIM_DIR:-"$CACHE_DIR/mysql-shim-$MYSQL_SHIM_REF"}

mkdir -p "$CACHE_DIR"

if [ ! -f "$LIBRARY_DIR/bin/build-dist.sh" ]; then
  if [ -n "${MYSQL_SHIM_DIR:-}" ]; then
    echo "fetch-mysql-shim: $MYSQL_SHIM_DIR is not a mysql-shim checkout." >&2
    exit 1
  fi
  WORK=$(mktemp -d "$CACHE_DIR/work.XXXXXX")
  trap 'rm -rf "$WORK"' EXIT
  curl --fail --silent --show-error --location --retry 3 --output "$WORK/source.tar.gz" \
    "https://github.com/erseco/mysql-shim/archive/$MYSQL_SHIM_REF.tar.gz"
  # Extract aside and rename, so an interrupted run never leaves half a library.
  tar -xzf "$WORK/source.tar.gz" -C "$WORK"
  rm -rf "$CACHE_DIR/mysql-shim-$MYSQL_SHIM_REF"
  mv "$WORK/mysql-shim-$MYSQL_SHIM_REF" "$CACHE_DIR/"
fi

MYSQL_SHIM_CACHE_DIR="$CACHE_DIR" sh "$LIBRARY_DIR/bin/build-dist.sh" "$TARGET"
