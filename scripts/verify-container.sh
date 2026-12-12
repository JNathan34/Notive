#!/usr/bin/env bash
set -euo pipefail
# The exercise creates, migrates and removes only isolated, randomly named fixture projects.
[[ ${GITHUB_ACTIONS:-false} == true || ${NOTIVE_DISPOSABLE_DOCKER_TEST:-} == yes ]] || exit 2
export COMPOSE_DISABLE_ENV_FILE=1
export FOLIO_IMAGE=folio-vault:local
export PUBLIC_ORIGIN=http://localhost:4180 FOLIO_PORT=4180 BIND_ADDRESS=127.0.0.1 BACKUP_INTERVAL_HOURS=0
export HOSTED_CLOUD=false
for key in GOOGLE DROPBOX ONEDRIVE OIDC MCP; do
  unset "${key}_CLIENT_ID" "${key}_CLIENT_SECRET" "${key}_ISSUER"
done
unset MCP_RESOURCE MCP_JWKS TRUSTED_PROXIES ALLOWED_ORIGINS
scratch=$(mktemp -d)
runid=notive-test-$(cat /proc/sys/kernel/random/uuid)
export COMPOSE_PROJECT_NAME=$runid
cleanup() {
  if [[ $? != 0 ]]; then docker compose logs --tail 30 vault || true; fi
  for project in "$runid" "$runid-recovery" "$runid-rollback"; do
    docker compose -p "$project" down --volumes --remove-orphans
  done
  rm -f "$scratch/cold.tar" "$scratch/cold.tar.sha256"
  rmdir "$scratch"
}
trap cleanup EXIT
boot() {
  docker compose up --no-build --wait --wait-timeout 120
  test "$(docker compose exec -T vault id -u)" != 0
  curl --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 http://127.0.0.1:4180/readyz
  curl --fail --silent --show-error http://127.0.0.1:4180/ | grep 'id="root"' > /dev/null
  curl --fail --silent --show-error http://127.0.0.1:4180/app/ | grep 'id="root"' > /dev/null
  curl --fail --silent --show-error http://127.0.0.1:4180/welcome/ | grep 'Your notes,' > /dev/null
  curl --fail --silent --show-error http://127.0.0.1:4180/welcome/download/ | grep 'ARM64' > /dev/null
  curl --fail --silent --show-error http://127.0.0.1:4180/welcome/media/Field-atlas.zip | cmp - docs/screenshots/Field-atlas.zip
}
exercise() {
  docker compose exec -T vault node --input-type=module - "$1" < scripts/container-check.mjs
}
boot
docker compose exec -T vault node -p 'process.version + " " + process.arch'
exercise setup
docker compose restart vault
boot
exercise restart
docker compose stop vault
bash deploy/volumes.sh save "$scratch/cold.tar"

export COMPOSE_PROJECT_NAME=$runid-recovery
bash deploy/volumes.sh restore "$scratch/cold.tar"
if bash deploy/volumes.sh restore "$scratch/cold.tar"; then echo 'Overwrote a nonempty volume.'; exit 1; fi
# Reconstruct a v4 fixture without staged transfers or login recovery and exercise the forward migration.
docker compose run --rm --no-deps -T vault node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite"
  const db = new DatabaseSync("/data/state/folio.sqlite")
  db.exec("BEGIN; DROP TABLE login_recovery; DROP TABLE upload_parts; DROP TABLE uploads; PRAGMA user_version=4; COMMIT;")
  db.close()
'
boot
exercise restore
docker compose stop vault
docker compose run --rm --no-deps -T vault node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite"
  const db = new DatabaseSync("/data/state/folio.sqlite")
  db.exec("PRAGMA user_version=9999")
  db.close()
'
if timeout 25 docker compose run --rm --no-deps -T vault node apps/server/main.ts; then
  echo 'Unexpected acceptance of unknown schema.'; exit 1
else
  [[ $? == 1 ]] || { echo 'Expected a failed startup.'; exit 1; }
fi
export COMPOSE_PROJECT_NAME=$runid-rollback
bash deploy/volumes.sh restore "$scratch/cold.tar"
boot
exercise rollback
echo 'Verified non-root setup, restart, cold restore, snapshot recovery, migration and rollback.'
