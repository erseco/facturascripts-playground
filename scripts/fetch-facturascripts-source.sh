#!/bin/sh
# Prepara el codigo oficial de FacturaScripts e imprime su directorio.
#
#   FS_CHANNEL=stable (por defecto)  ZIP oficial del canal stable, con vendor/ y node_modules/
#   FS_CHANNEL=dev                   rama master de NeoRazorX/facturascripts
#   FS_REF, FS_REF_BRANCH            otro repositorio git, para probar cambios propios
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
CACHE_DIR=${CACHE_DIR:-"$REPO_DIR/.cache/facturascripts-source"}
mkdir -p "$CACHE_DIR"

if [ -z "${FS_REF:-}" ]; then
  case "${FS_CHANNEL:-stable}" in
    stable)
      if [ -n "${FS_REF_BRANCH:-}" ]; then
        echo "FS_REF_BRANCH necesita FS_REF o FS_CHANNEL=dev" >&2
        exit 1
      fi
      VERSION=$("$SCRIPT_DIR/detect-official-versions.sh" stable)
      RELEASE_DIR="$CACHE_DIR/release-$VERSION"
      if [ ! -d "$RELEASE_DIR" ]; then
        # Se prepara aparte y se renombra: una descarga cortada no deja nada a medias.
        WORK=$(mktemp -d "$CACHE_DIR/work.XXXXXX")
        trap 'rm -rf "$WORK"' EXIT
        trap 'exit 1' INT TERM
        curl --fail --location --silent --show-error --retry 3 --output "$WORK/core.zip" \
          "https://facturascripts.com/DownloadBuild/1/$VERSION"
        unzip -q "$WORK/core.zip" -d "$WORK"
        mv "$WORK/facturascripts" "$RELEASE_DIR"
      fi
      printf '%s\n' "$RELEASE_DIR"
      exit 0
      ;;
    dev) FS_REF="https://github.com/NeoRazorX/facturascripts.git" ;;
    *) echo "Canal invalido: $FS_CHANNEL (usa stable o dev)" >&2; exit 1 ;;
  esac
fi

REF_BRANCH=${FS_REF_BRANCH:-master}
CLONE_DIR="$CACHE_DIR/repository"
if [ ! -d "$CLONE_DIR/.git" ]; then
  git clone --depth 1 --branch "$REF_BRANCH" "$FS_REF" "$CLONE_DIR" >&2
else
  # El clon guardado puede venir de otro FS_REF.
  git -C "$CLONE_DIR" remote set-url origin "$FS_REF" >&2
  git -C "$CLONE_DIR" fetch --depth 1 origin "$REF_BRANCH" >&2
  git -C "$CLONE_DIR" checkout -B "$REF_BRANCH" FETCH_HEAD >&2
fi

printf '%s\n' "$CLONE_DIR"
