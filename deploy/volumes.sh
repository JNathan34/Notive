#!/usr/bin/env bash
# Run only against a stopped Compose project. Never replace an existing snapshot or populated volume.
set -euo pipefail
umask 077
if [[ $# != 2 || ( $1 != save && $1 != restore ) ]]; then
  echo 'Usage: bash deploy/volumes.sh save|restore /protected/unique-name.tar' >&2
  exit 2
fi
target=$2
compose=(docker compose)
if [[ -n "${NOTIVE_HOSTED_ENV:-}" ]]; then
  [[ "$NOTIVE_HOSTED_ENV" == /* && -f "$NOTIVE_HOSTED_ENV" ]] || { echo 'Supply a private absolute server.env path.' >&2; exit 2; }
  compose+=(--env-file "$NOTIVE_HOSTED_ENV" -f compose.yaml -f deploy/hosted.yaml)
fi
running=$("${compose[@]}" ps --status running --quiet vault)
if [[ -n $running ]]; then echo 'Stop vault cleanly before copying its volumes.' >&2; exit 1; fi
run=("${compose[@]}" run --no-deps --rm -T vault)
if [[ $1 == save ]]; then
  set -o noclobber
  [[ ! -e $target && ! -e $target.sha256 ]] || { echo 'Choose a new archive path.' >&2; exit 1; }
  "${run[@]}" sh -ec '
    cd /data
    test -s state/folio.sqlite
    tar -cf - vaults state backups config
  ' > "$target"
  tar -tf "$target" > /dev/null
  sha256sum < "$target" > "$target.sha256"
else
  # Only restore your own trusted, offline copies. A checksum alone cannot authenticate an archive.
  [[ -s $target && -s $target.sha256 ]]
  [[ $(sha256sum < "$target") == "$(cat "$target.sha256")" ]] || { echo 'Checksum mismatch.' >&2; exit 1; }
  "${run[@]}" sh -ec '
    cd /data
    for d in vaults state backups config; do
      test -d "$d" && test -z "$(ls -A "$d")" || { echo "Restore requires all four empty volumes." >&2; exit 1; }
    done
    umask 077
    tar --no-same-owner --no-overwrite-dir -xf -
    test -s state/folio.sqlite
  ' < "$target"
fi
echo "Volume $1 completed. Protect the archive and checksum."
