# Private Notive server with dedicated HTTPS

The shared website uses [Cloudflare](CLOUDFLARE.md). This optional Docker profile is for a separately approved private Linux host. It is not connected to the public website.

**Private deployment recipe.** This is the operator path. A person using the hosted edition opens the site or installs a configured app. They can work locally or choose a storage account on the provider’s own screen. No developer credentials belong in the client.

The [private server guide](HOSTING.md) covers the simpler single-owner edition, including existing reverse proxies, ZimaOS and port mappings. This profile is for a dedicated Linux Docker host where Caddy can own HTTP and HTTPS. It has passed a [localhost HTTPS drill](https://github.com/JNathan34/Notive/actions/runs/49006786592) on independent x64 and ARM64 Linux runners. It has no assigned public address or customer accounts.

## What runs

| Component    | Boundary                                                                                                                                                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Caddy 2.11.9 | [Pinned Alpine image](../deploy/edge.Dockerfile), high internal ports, UID 1000, read-only root, managed certificate storage. HTTP redirects to HTTPS. The only published ports belong to this service.                                                                     |
| Notive       | One unprivileged Node 26 process serves the marketing site, production PWA, cookie and device sessions, storage broker and sync API. An internal Docker network reserves a distinct address for each service. Only the immediate proxy is trusted.                          |
| Persistence  | Local SQLite with WAL and four separately mounted volumes. Vault files, state, configuration and verified snapshots have different lifecycles. Run one writer per deployment.                                                                                               |
| Keys         | Separate read-only mount owned by the runtime UID. The generated setup and token keys and optional provider secrets stay outside the build, backups and browser. Back up this directory separately. Losing the token key prevents access to encrypted provider credentials. |
| Exposure     | Hosted cloud enrolment starts disabled. The proxy blocks MCP and discovery. [Remote MCP](MCP.md) requires an independently reviewed host, authorization server and routing policy.                                                                                          |

[Compose overlay](../deploy/hosted.yaml) · [Proxy policy](../deploy/Caddyfile.hosted) · [Initializer](../deploy/init-host.sh) · [HTTPS verification](../scripts/verify-hosted.sh)

## Choose the host first

1. Confirm the hostname, host owner, approved application directory, storage capacity, DNS routing, inbound firewall, recovery owner and operational budget. Do not deploy to a shared NAS by guessing the ports or mount names. Choose a genuinely unused project name and directory.
2. Use [Docker Compose 2.24.4 or newer](https://docs.docker.com/reference/compose-file/merge/) and BuildKit. Use a local SSD with reliable inode, rename, link and flush semantics. As an initial sizing estimate for private review allow two CPU cores, 4 GiB RAM, free space for the build, working vaults, SQLite history and multiple copies of backups. This estimate is not a benchmark. Rehearse recovery at expected volume and concurrency before admitting users.
3. Inspect existing services, networks, routes and volume names on the chosen host. The proposed network is `172.28.184.0/29` with proxy `.2` and backend `.3`. Choose a non-overlapping subnet and distinct addresses before use. Check the host’s free ports 80 and 443. Behind an established proxy use [the private server instructions](HOSTING.md#private-network-and-https) with file-backed secrets and an approved hostname instead of starting a second edge service.

```sh
docker compose version
docker compose ls
docker network ls
docker volume ls
docker ps --format '{{.Names}} {{.Ports}}'
ip route
ss -lnt
df -h
```

## Set up an isolated instance

The commands below assume a rootful Linux Docker host, a trusted administrator shell and a fresh checkout or extracted deployment package. The example variables refer to a **loopback rehearsal**. Keep the working directory at the source root. Use a clean shell so inherited configuration cannot override the selected env file.

```sh
umask 077
export NOTIVE_HOSTED_ENV=/srv/notive-review/server.env
bash deploy/init-host.sh /srv/notive-review localhost
notive_compose() {
  docker compose --env-file "$NOTIVE_HOSTED_ENV" -f compose.yaml -f deploy/hosted.yaml "$@"
}
notive_compose config --quiet
notive_compose up -d --build --wait
notive_compose ps
```

The initializer creates a **new** directory with mode 0700, two private 32-byte random keys in base64, a unique project name and image tags. It refuses to replace existing data. It prints callback addresses without printing secrets. Run it as UID 1000 or the administrator. For rootless Docker or user namespaces, map the container’s UID 1000 to its host ID and restrict the secret directory and files to that ID. Never make them world-readable as a workaround. The host directory must be outside the source tree.

Caddy uses its internal CA for localhost. Verify its leaf using a private CA copy scoped to the client. The test never changes host certificate trust.

```sh
notive_compose exec -T edge cat /data/caddy/pki/authorities/local/root.crt > /srv/notive-review/localhost-ca.crt
curl --fail --cacert /srv/notive-review/localhost-ca.crt https://localhost/readyz
curl --fail --cacert /srv/notive-review/localhost-ca.crt https://localhost/welcome/ -o /dev/null
```

For a shared HTTPS test, prepare a separate new store with the **approved** host in place of `localhost`. Set `NOTIVE_BIND` in that private env file to the approved host interface. Reserve the chosen network and both host ports before start. A public DNS name needs correct A and any AAAA records, reachable [ACME validation](https://caddyserver.com/docs/automatic-https) and permission to obtain certificates. Protect access during setup. Restrict the test audience at the network or ingress and provider layers. Keep ACME reachability in mind when using an allowlist. Do not open public enrolment as a test shortcut.

## Finish setup and test a real account

1. Read the setup key locally in a private terminal with `notive_compose exec -T vault cat /run/secrets/notive/setup.key`. Open `https://HOST/app/`, select **Self-hosted server**, use the exact origin and create the owner. Check sign-in from another profile. The website is `https://HOST/welcome/`. Keep the same origin for the PWA and callbacks. The native system browser uses `/pair/`.
2. Register each service as described in [Cloud storage](CLOUD.md#operator-configuration). Use the exact redirects printed by the initializer. Put each client ID in `server.env`. Enter its secret through the host secret manager or a private file editor, one value per file, with 0600 permissions. The runtime must have read access. Do not put values in command arguments, shell history or tickets.

| Public ID variable                  | Secret filename under the separate secrets directory | Exact callback path               |
| ----------------------------------- | ---------------------------------------------------- | --------------------------------- |
| `GOOGLE_CLIENT_ID`                  | `google`                                             | `/api/v1/cloud/google/callback`   |
| `ONEDRIVE_CLIENT_ID`                | `onedrive`                                           | `/api/v1/cloud/onedrive/callback` |
| `DROPBOX_CLIENT_ID`                 | `dropbox`                                            | `/api/v1/cloud/dropbox/callback`  |
| `OIDC_CLIENT_ID` with `OIDC_ISSUER` | `oidc`                                               | `/api/v1/auth/oidc/callback`      |

3. Recreate the vault with `notive_compose up -d --force-recreate --wait vault`. Confirm which connections are offered. Only enable `HOSTED_CLOUD=true` after the owner is ready to admit new identities through the selected registrations. The test should use isolated accounts and an approved test origin. An existing password owner retains a separate sign-in path.
4. Run the [live provider procedure](CLOUD.md) separately for Google, Dropbox and both kinds of OneDrive account. Record first consent, renewal, interrupted transfers, two clients, restoration and account removal. An adapter fixture or the local HTTPS drill cannot demonstrate external consent.
5. Set `VITE_HOSTED_ORIGIN` to this same trusted HTTPS origin when **building** native releases. Rebuild, then verify the provider chooser and approval return on each device. This is a public origin, never a secret. Without it the apps can work locally or connect to an explicitly entered HTTPS server.

## Operations and rollback

- Monitor `/livez`, `/readyz`, TLS expiry and disk space externally. Independently monitor authenticated backup status, last successful off-host copy, SQLite size and restore time. Do not make API cookies part of a URL. The backend logs a bounded event category and status for server failures. The proxy suppresses access and request-error loggers. Keep intermediary logs free of queries, headers, bodies and sign-in URLs too.
- General requests have a 900 per minute per-IP limit. Setup and password login each have an eight per minute limit. Device authorizations and uploads have tighter endpoint-specific controls. The proxy and direct uploads cap single files at 96 MiB. Chunk requests are limited to 2 MiB. Configure upstream abuse, storage, account and cost controls before wider enrolment.
- Every day and before an upgrade, save a consistent cold backup. Set an alert if the job, restart or separate encrypted off-host copy fails. Application snapshots alone do not capture operators, history or identity records. The archive contains sensitive material. Retain the private keys separately and protect Caddy certificate storage.

```sh
snapshot="/protected/notive-$(date -u +%Y%m%dT%H%M%SZ).tar"
notive_compose stop edge vault
bash deploy/volumes.sh save "$snapshot"
notive_compose up -d --no-build --wait
```

If backup fails, retain the last verified archive and bring the same known-good service back before investigating. Test restore under a new `COMPOSE_PROJECT_NAME`, an isolated matching store, separate unused ports and a free network. Run `bash deploy/volumes.sh restore "$snapshot"` before starting the blank database. Point it at the matching encryption key. Verify owner sign-in, a test attachment, snapshots, scopes and backup copies. Avoid external writes from a restored copy. Rehearse with synthetic data and keep real restores isolated.

Keep the previous image tags and matching source. Assign fresh tags in `server.env` before building a new release. Stop the old service, take the snapshot, then build and start the selected versions together. If readiness, migration or content verification fails, stop the new service, preserve its volumes, restore the pre-upgrade archive into a new project and use the previous matching images. Never point an older binary at a newer schema. Keep original volumes until independent verification and explicit disposal approval.

## Remaining public release decisions

The private drill used a local certificate and a synthetic provider ID. Before any public service, review privacy, legal terms, identity provider production approvals, the signing policy, incident response, monitoring, enrolment limits and restore evidence. No domain, paid service, production OAuth client or release approval is supplied by this repository.
