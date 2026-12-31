#!/bin/sh

# Copy fsdev (https://github.com/elguitarraverde/fsdev), the command line that the
# console runs, into a directory, with its own Composer dependencies:
#
#   <target>/src/  <target>/vendor/
#
# It comes from the branch "playground" of a fork, with the changes that are waiting
# upstream (elguitarraverde/fsdev#2 to #5), at a fixed commit.
#
# Usage: scripts/copy-fsdev.sh <target directory>

set -eu

TARGET=${1:?Usage: $0 <target directory>}
COMMIT=0e5f82601495343191ef4556cf3820ded0dad484

if ! command -v composer >/dev/null 2>&1; then
  echo "copy-fsdev: composer is required to install the dependencies of fsdev." >&2
  exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
trap 'exit 1' INT TERM

curl --fail --location --silent --show-error --retry 3 --output "$WORK/fsdev.tar.gz" \
  "https://codeload.github.com/erseco/fsdev/tar.gz/$COMMIT"
mkdir "$WORK/fsdev"
tar -xzf "$WORK/fsdev.tar.gz" -C "$WORK/fsdev" --strip-components=1
composer install --working-dir="$WORK/fsdev" --no-dev --prefer-dist --no-progress \
  --no-interaction --no-scripts --ignore-platform-reqs >&2

rm -rf "$TARGET"
mkdir -p "$TARGET"
# Without vendor/bin: links that the bundle cannot have.
rm -rf "$WORK/fsdev/vendor/bin"
cp -R "$WORK/fsdev/src" "$WORK/fsdev/vendor" "$WORK/fsdev/composer.json" "$TARGET/"
