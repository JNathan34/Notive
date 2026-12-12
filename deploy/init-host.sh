#!/usr/bin/env bash
# Prepares an empty per-deployment secret store without starting a service.
set -euo pipefail
umask 077
[[ $# -eq 2 ]] || { echo "Usage: bash deploy/init-host.sh /new/private/directory hostname" >&2; exit 2; }
target=$1
host=$2
[[ "$target" =~ ^/[A-Za-z0-9_./-]+$ && "$target" != / && "$target" != */ && ! -e "$target" && ! -L "$target" ]] || {
  echo 'Choose an unused absolute directory without spaces.' >&2; exit 2;
}
[[ "$host" == localhost || ( ${#host} -le 253 && "$host" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ) ]] || {
  echo 'Use the approved lower-case hostname with no scheme, port or path.' >&2; exit 2;
}
IFS=. read -ra labels <<< "$host"
for label in "${labels[@]}"; do
  [[ "$label" != -* && "$label" != *- && ${#label} -le 63 ]] || exit 2
done
if [[ $(id -u) != 1000 && $(id -u) != 0 ]]; then
  echo 'Use the rootful Docker host administrator or UID 1000. See docs/HOSTED.md for remapped users.' >&2
  exit 2
fi
repo=$(cd "$(dirname "$0")/.." && pwd -P)
[[ "$(realpath -m "$target")" == "$target" && "$target/" != "$repo/"* ]] || {
  echo 'Use a canonical directory outside the source tree.' >&2; exit 2;
}
mkdir -m 700 "$target"
mkdir -m 700 "$target/secrets"
for file in tokens.key setup.key; do
  head -c 32 /dev/urandom | base64 > "$target/secrets/$file"
done
id=$(head -c 5 /dev/urandom | od -An -tx1 | tr -d ' \n')
cat > "$target/server.env" <<ENV
NOTIVE_HOST=$host
NOTIVE_PROJECT=notive-$id
NOTIVE_BIND=127.0.0.1
NOTIVE_SECRET_DIR=$target/secrets
NOTIVE_SUBNET=172.28.184.0/29
NOTIVE_PROXY_IP=172.28.184.2
NOTIVE_VAULT_IP=172.28.184.3
FOLIO_IMAGE=notive-$id-vault:0.1.0
NOTIVE_EDGE_IMAGE=notive-$id-edge:0.1.0
HOSTED_CLOUD=false
GOOGLE_CLIENT_ID=
ONEDRIVE_CLIENT_ID=
DROPBOX_CLIENT_ID=
BACKUP_INTERVAL_HOURS=24
BACKUP_RETENTION=14
ENV
if [[ $(id -u) == 0 ]]; then
  chown 1000:1000 "$target/secrets" "$target/secrets/setup.key" "$target/secrets/tokens.key"
fi
echo "Prepared a new store and server.env. No containers started. Keep both private."
for service in google onedrive dropbox; do
  echo "https://$host/api/v1/cloud/$service/callback"
done
