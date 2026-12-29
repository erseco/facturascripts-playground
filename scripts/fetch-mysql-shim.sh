#!/bin/sh
# Install the MySQL-dialect-on-SQLite library.
#
# The library is https://github.com/erseco/mysql-shim. It is taken from a pinned
# commit, and its own bin/build-dist.sh adds the WordPress translator (pinned and
# checksum verified).
#
# This script adds SOURCE.json: the commit, and a checksum of the PHP files.
# tests/e2e/mysql-shim.spec.mjs compares it with what runs.
#
# Usage: scripts/fetch-mysql-shim.sh <target directory>
#
# Environment:
#   MYSQL_SHIM_DIR  Local mysql-shim checkout to use instead of the pinned commit.
#   MYSQL_SHIM_REF  Another commit (its full id) to use instead of the pinned one.

set -eu

# Full id of a commit on that repository's main branch.
# v0.2.4
MYSQL_SHIM_PINNED_REF="902aa59a26a3710e4543a1f526c065096b1c4811"

TARGET=${1:?Usage: $0 <target directory>}
SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)
CACHE_DIR="$REPO_DIR/.cache/mysql-shim"
REF=${MYSQL_SHIM_REF:-"$MYSQL_SHIM_PINNED_REF"}
# A branch or a tag could move under us.
if [ "${#REF}" -ne 40 ] || ! printf '%s\n' "$REF" | grep -Eqx '[0-9a-f]{40}'; then
  echo "fetch-mysql-shim: MYSQL_SHIM_REF must be a full commit id, not $REF." >&2
  exit 1
fi
LIBRARY_DIR=${MYSQL_SHIM_DIR:-"$CACHE_DIR/mysql-shim-$REF"}

mkdir -p "$CACHE_DIR"

if [ ! -f "$LIBRARY_DIR/bin/build-dist.sh" ]; then
  if [ -n "${MYSQL_SHIM_DIR:-}" ]; then
    echo "fetch-mysql-shim: $MYSQL_SHIM_DIR is not a mysql-shim checkout." >&2
    exit 1
  fi
  WORK=$(mktemp -d "$CACHE_DIR/work.XXXXXX")
  trap 'rm -rf "$WORK"' EXIT
  curl --fail --silent --show-error --location --retry 3 --output "$WORK/source.tar.gz" \
    "https://github.com/erseco/mysql-shim/archive/$REF.tar.gz"
  # GitHub changes the archive prefix after a rename. Keep checking the commit.
  mkdir "$WORK/source"
  tar -xzf "$WORK/source.tar.gz" -C "$WORK/source"
  set -- "$WORK/source"/*-"$REF"
  if [ "$#" -ne 1 ] || [ ! -f "$1/bin/build-dist.sh" ] || [ ! -f "$1/autoload.php" ]; then
    echo "fetch-mysql-shim: expected one library directory for $REF." >&2
    exit 1
  fi
  # Publish under the stable cache name, even if another build finishes first.
  mv "$1" "$WORK/mysql-shim-$REF"
  if [ -d "$LIBRARY_DIR" ] && [ ! -f "$LIBRARY_DIR/bin/build-dist.sh" ]; then
    rm -rf "$CACHE_DIR/mysql-shim-$REF"
  fi
  mv "$WORK/mysql-shim-$REF" "$CACHE_DIR/" 2>/dev/null || [ -f "$LIBRARY_DIR/bin/build-dist.sh" ]
fi

MYSQL_SHIM_CACHE_DIR="$CACHE_DIR" sh "$LIBRARY_DIR/bin/build-dist.sh" "$TARGET"

# One checksum for all: of the list "<sha256>  ./<path>" in the order of the paths.
CHECKSUM=$(cd "$TARGET" && find . -type f -name '*.php' -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -d ' ' -f 1)
[ -z "${MYSQL_SHIM_DIR:-}" ] || REF=local
printf '{"repository":"erseco/mysql-shim","ref":"%s","sha256":"%s"}\n' "$REF" "$CHECKSUM" > "$TARGET/SOURCE.json"
