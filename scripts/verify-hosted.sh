#!/usr/bin/env bash
# This HTTPS drill uses only localhost in a disposable Linux environment. No public
# certificate order, account, DNS change or host trust installation is made.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  [[ "${NOTIVE_DISPOSABLE_DOCKER_TEST:-}" == yes && -z "${DOCKER_HOST:-}" ]] || exit 2
  [[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix:///var/run/docker.sock ]] || exit 2
fi
umask 077
scratch=$(mktemp -d)
[[ -d "$scratch" && -O "$scratch" ]]
export COMPOSE_DISABLE_ENV_FILE=1
export COMPOSE_PROJECT_NAME=notive-hosted-$(cat /proc/sys/kernel/random/uuid)
export NOTIVE_HTTP_PORT=12880 NOTIVE_TLS_PORT=12443 NOTIVE_BIND=127.0.0.1
export NOTIVE_HOST=localhost FOLIO_IMAGE=folio-vault:local NOTIVE_EDGE_IMAGE="$COMPOSE_PROJECT_NAME-edge:check"
export GOOGLE_CLIENT_ID=fixture HOSTED_CLOUD=false
unset TRUSTED_PROXIES ALLOWED_ORIGINS OIDC_CLIENT_ID DROPBOX_CLIENT_ID ONEDRIVE_CLIENT_ID
settings="$scratch/host"
sudo bash deploy/init-host.sh "$settings" localhost
if sudo bash deploy/init-host.sh "$settings" localhost > /dev/null 2>&1; then
  echo 'A second setup overwrote the original.' >&2
  exit 1
fi
sudo sh -eu -c '
  umask 077
  head -c 32 /dev/urandom | base64 > "$1/secrets/google"
  chown 1000:1000 "$1/secrets/google"
  chown "$2" "$1" "$1/server.env"
' sh "$settings" "$(id -u)"
compose() {
  docker compose --env-file "$settings/server.env" -f compose.yaml -f deploy/hosted.yaml "$@"
}
cleanup() {
  if [[ $? != 0 ]]; then bash scripts/container-status.sh "$COMPOSE_PROJECT_NAME" || true; fi
  compose down --volumes --remove-orphans
  sudo rm -f "$settings/secrets/google" "$settings/secrets/setup.key" "$settings/secrets/tokens.key"
  sudo rmdir "$settings/secrets"
  rm -f "$settings/server.env" "$scratch/root.crt" "$scratch/sample.zip" "$scratch/first.crt"
  rmdir "$settings" "$scratch"
}
trap cleanup EXIT
trap 'echo "Hosted validation failed at script line $LINENO." >&2' ERR
compose config --quiet
compose build edge
compose run --rm -T --no-deps edge validate --config /etc/caddy/Caddyfile --adapter caddyfile
compose up -d --no-build --wait --wait-timeout 120
for service in edge vault; do
  [[ "$(compose exec -T "$service" id -u)" != 0 ]]
  [[ "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$(compose ps -q "$service")")" == true ]]
done
[[ "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$(compose ps -q vault)")" == 0 ]]
compose exec -T vault sh -ec '
  test -s /run/secrets/notive/setup.key
  test ! -w /run/secrets/notive/tokens.key
  test ! -e /data/config/tokens.key
  test -z "$GOOGLE_CLIENT_SECRET"
'
proxy(){
  curl --max-time 15 --noproxy '*' --silent --show-error --cacert "$scratch/root.crt" \
       --connect-to localhost:443:127.0.0.1:12443 "$@"
}
verify() {
  echo 'Checking TLS, redirects, static assets and API isolation.'
  for _ in {1..20}; do
    if compose exec -T edge cat /data/caddy/pki/authorities/local/root.crt > "$scratch/root.crt" 2>/dev/null && test -s "$scratch/root.crt"; then break; fi
    sleep 1
  done
  test -s "$scratch/root.crt"
  proxy --fail --retry 10 --retry-all-errors --retry-delay 1 https://localhost/readyz | grep '"ok":true' > /dev/null
  local upgrade home
  upgrade=$(curl --silent --show-error --noproxy '*' --max-time 10 --connect-to localhost:80:127.0.0.1:12880 -o /dev/null -w '%{response_code} %{redirect_url}' http://localhost/app/)
  [[ "$upgrade" == '308 https://localhost/app/' ]] || { echo 'Wrong HTTP redirect destination.' >&2; exit 1; }
  home=$(proxy -o /dev/null -w '%{response_code} %{redirect_url}' https://localhost/)
  [[ "$home" == '302 https://localhost/welcome/' ]] || { echo 'Wrong homepage redirect destination.' >&2; exit 1; }
  proxy --fail https://localhost/welcome/ | grep 'Your notes,' > /dev/null
  proxy --fail https://localhost/app/ | grep 'id="root"' > /dev/null
  proxy --fail 'https://localhost/?connected=google' | grep 'id="root"' > /dev/null
  proxy --fail https://localhost/welcome/media/Field-atlas.zip > "$scratch/sample.zip"
  cmp "$scratch/sample.zip" docs/screenshots/Field-atlas.zip
  echo 'Checking the restricted provider list and allowed origin.'
  proxy --fail -H 'Origin: https://localhost' -H 'X-Folio-Client: 1' https://localhost/api/v1/setup | grep '"available":\["google"\]' > /dev/null
  [[ "$(proxy -o /dev/null -w '%{response_code}' -H 'Origin: https://other.invalid' -H 'X-Folio-Client: 1' https://localhost/api/v1/setup)" == 403 ]]
  [[ "$(proxy -o /dev/null -w '%{response_code}' https://localhost/mcp)" == 404 ]]
  proxy -o /dev/null 'https://localhost/api/v1/cloud/google/callback?code=notive-dummy-log-canary'
}
verify
cp "$scratch/root.crt" "$scratch/first.crt"
compose up -d --no-build --force-recreate --wait --wait-timeout 120
verify
cmp "$scratch/root.crt" "$scratch/first.crt"
logged=$(compose logs --no-color vault edge)
if grep -q 'notive-dummy-log-canary' <<<"$logged"; then
  echo 'Sensitive callback query reproduced in logs.' >&2
  exit 1
fi
echo 'Verified restricted local HTTPS, server isolation, secret mounts, redirects, CORS, callback log hygiene and certificate persistence.'
