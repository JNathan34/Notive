# Self-hosting Notive

This build targets a single private server and one local administrator. The server runs separately from the devices that edit a vault. It uses ordinary files under one directory per vault and SQLite for identities, metadata, version history, permissions and recovery. Browser users can work offline, then reconnect. Keep this personal server separate from the [shared Cloudflare website](CLOUDFLARE.md). Use synthetic data for the first restore and upgrade drill. The [local checks](VALIDATION.md) and earlier [native Linux AMD64 and ARM64 runs](https://github.com/JNathan34/Notive/actions/runs/49007780403) used real Docker. A particular NAS still needs its own filesystem and restore checks.

## Start a supplied private image

Use a fresh Linux Docker host with Compose 2.24.4 or newer. The private handoff includes `Docker/amd64` for x64 and `Docker/arm64` for 64-bit Arm. Each has a compressed image built from `b8ef3d547494`, a loopback-only Compose file, a cold backup helper and a separate [ZimaOS template](#zimaos). Both images passed a second installation into fresh offline Docker engines. The review configuration disables image pulls, uses the project `notive-review` and requires no account credentials to start.

1. Check `docker info --format '{{.Architecture}}'`, `docker compose ls`, `docker image ls`, `docker volume ls` and `ss -lnt`. Stop on an existing project, image tag or volumes with those names, or a listener on port 4180. Use a clean shell with no Compose overrides or unrelated `.env`.
2. Compare the archive with the [trusted checksums](review-0.1.0.sha256). In the matching folder run the commands below. On Arm, change `amd64` to `arm64` in the filename.
3. Follow the owner setup in the next section. Skip the source build. Keep the same directory and project for starts, stops and [backups](#backup-and-restore-drill).

```sh
docker image load -i Notive-0.1.0-linux-amd64.tar.gz
docker compose config --quiet
docker compose up -d --no-build --pull never --wait
docker compose ps
```

The supplied files use fixed local settings and the image tag for that review. To serve another device or add a provider, plan a private HTTPS installation first. For a NAS, the supplied template uses `notive-review-nas`, the same local image, and the proposed folder `/DATA/AppData/notive-review`. Check the actual NAS path and use new directories. It is an alternative to the named-volume setup.

## Local evaluation with Docker Compose

Use a current Docker installation with the Compose plugin and BuildKit. Use a fresh source directory. No published image is required. The example binds only to the host loopback address. Check `docker compose ls`, `docker volume ls`, existing images and listening ports first. The default project is `folio` for compatibility. An existing deployment with that name may have data. Select a fresh project name with `COMPOSE_PROJECT_NAME`, a unique `FOLIO_IMAGE` tag and a free loopback port for any independent installation. Keep these settings for all commands in that installation.

Budget at least two CPU cores, 4 GiB RAM and space for the build, original files, SQLite, history, staging and multiple backups as an initial estimate. Measure memory and storage on a copy of the real workload. Use a current Linux AMD64 or ARM64 Docker Engine with BuildKit and Compose 2.24.4 or newer. The main build uses a digest-pinned Node 26 base. Build on the target architecture.

```sh
docker compose config --quiet
docker compose build
docker compose up -d --wait
docker compose ps
docker compose exec vault cat /data/config/setup.key
```

Keep that key private. Visit http://localhost:4180 on this host. Choose **Self-hosted server** and enter the same address. The wizard asks for this key, a username and a password of at least 12 characters. Use a long, unique password. Create a new vault. Make a test note and open sync activity. Check its contents from another browser profile after signing in. Reopening the setup screen should only offer sign-in. Save a verified backup before adding significant data.

An alternative is to run Node directly from the repository root on a trusted machine. Install Node 26, then run `npm ci --ignore-scripts`, `npm run build` and `npm start`. The default data root is `./data` and the initial setup key is in `data/config/setup.key`. Node reads environment variables from the process. To load a private local file explicitly use `node --env-file=.env apps/server/main.ts`. Use canonical absolute paths when overriding directories.

## Data layout

| Mounted location | Contents                                                                                                                                               | Recovery requirement                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `/data/vaults`   | Each vault UUID has its own Markdown, canvas, folder and attachment tree.                                                                              | Retain contents and filenames. File names alone cannot recover all history.                                                  |
| `/data/state`    | `folio.sqlite` including session digests, encrypted provider tokens, user records, versions, write intents, receipts, grants and the backup catalogue. | Back up the database and its SQLite side files together with the process stopped. Restrict access like the notes themselves. |
| `/data/config`   | Generated setup key and provider token encryption key.                                                                                                 | Back up separately with access control. Anyone with both state and keys can recover tokens.                                  |
| `/data/backups`  | Verified ZIP snapshots named by UUID.                                                                                                                  | Keep independent copies on separate media.                                                                                   |

The four locations must be canonical, private, writable, disjoint directories. Compose uses named volumes. For bind mounts, pre-create them and give the container's `node` user access, with mode 0700 on POSIX directories. Verify its actual UID and GID in your image. Keep SQLite on a local filesystem. File creation and move depend on local atomic hard links, rename and reliable flushes. A share or filesystem that lacks these semantics is unsuitable. Never put live operational state inside a vault or mount a live user directory across different trust domains. External file edits are detected on scans. Pause competing writers during changes and recovery. One process per data set, with no parallel STDIO writer against the same files.

The runtime drops capabilities, uses a read-only root filesystem, a small temporary filesystem, a non-root user, health checks, limited log rotation, a two-minute stop grace and an automatic restart policy. The recipe uses the [official Node image family](https://github.com/nodejs/docker-node) and avoids forcing an x86 platform. Build and exercise each architecture independently. For a local build on one selected architecture use `docker buildx build --platform linux/arm64 --load --tag folio-vault:local .` or substitute `linux/amd64`. [Docker's multi-platform guide](https://docs.docker.com/build/building/multi-platform/) describes build support. Review and update the pinned multi-architecture digest before a release.

[CasaOS and ZimaOS example](../deploy/casaos.yaml) expects a locally built image. Adapt paths, permissions and network isolation on the specific NAS first. For Unraid, TrueNAS, Synology, Linux, Windows Docker Desktop and ARM64 hosts use the same four volume boundaries. These are deployment targets. No appliance or architecture is certified.

## ZimaOS

The [CasaOS-compatible example](../deploy/casaos.yaml) is a starting point for a new installation. No ZimaOS service was modified in this review. Prefer a separate private host name and an existing trusted LAN reverse proxy. Never forward the personal server through the public Notive site.

1. On the NAS review installed apps, Docker projects, images, volumes, networks, disk space and port owners. Use `docker compose ls`, `docker ps --format '{{.Names}} {{.Ports}}'`, `docker volume ls`, `docker image ls`, `docker network ls`, `df -h` and `ss -lnt`. Stop if the proposed app, project, tag, hostname, port or directories are occupied. Agree on a fresh application directory and a separate source directory. Keep live SQLite on a local Linux filesystem.
2. Extract the reviewed source in its own directory. Build with `docker build --target runtime --tag notive-private:0.1.0 .`. Run `docker run --rm --entrypoint id notive-private:0.1.0` and note the numeric UID and GID. The template expects 1000 for both. Change the template's image field to the chosen local tag. If importing into the graphical manager, use local image operation and disable an automatic pull from a registry.
3. In your **copy** of the YAML, set the project name, keep the internal service key consistent with `x-casaos.main`, and replace all four example host paths. Create fresh directories named `vaults`, `state`, `config` and `backups` under the approved data directory. Use mode 0700 and give only the application UID access. Do not change ownership recursively on an existing tree. Keep the four container destinations as written. Retain read-only root, health check, dropped capabilities and no-new-privileges.
4. Map a free loopback port to container port 4180. For a proxy running on the host, route the agreed private HTTPS name to `http://127.0.0.1:<chosen-port>`. A proxy in another container has its own loopback. Attach both services to an isolated network, remove the published port, route to `http://folio:4180` and trust only the proxy IP. Preserve Host, scheme and forwarded client IP. Set `PUBLIC_ORIGIN` to the exact private HTTPS origin. Keep hosted enrolment off.
5. Import the reviewed YAML as a custom app, or run `docker compose -f deploy/casaos.yaml config --quiet` and `docker compose -f deploy/casaos.yaml up -d --wait` against your edited copy. Check `/readyz`. In a private NAS terminal read the one-time setup key with `docker compose -f deploy/casaos.yaml exec folio cat /data/config/setup.key`. Open the actual HTTPS address, create the owner and verify a disposable note after a restart and backup restore. Ensure the service is inaccessible from untrusted networks.
6. Back up all four bind directories with the app stopped. Preserve metadata and encrypt the off-device copy. For recovery use new bind directories, a fresh project, the matching image tag and an isolated hostname. The named-volume helper below assumes the standard `vault` service and Compose layout. A NAS import uses the paths and `folio` service from the separate template.

## Configuration

Copy [the sample](../.env.example) into a private `.env` only if changing defaults. Set secrets through the deployment environment or a secret manager, protect backups, and restrict Docker daemon access. Avoid sending the expanded Compose configuration in a support request.

| Setting                                                          | Behaviour                                                                                                                                                                                           |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_ORIGIN`                                                  | Exact browser origin with no path, query or fragment. Defaults to `http://localhost:4180`. HTTPS is required beyond loopback.                                                                       |
| `FOLIO_PORT` and `BIND_ADDRESS`                                  | Host mapping in Compose, defaults 4180 and `127.0.0.1`. Set the public origin to match the URL people actually visit.                                                                               |
| `HOST` and `PORT`                                                | Direct Node listener. Docker listens on 4180 internally. Only publish the reverse proxy for remote use.                                                                                             |
| `DATA_DIR`, `VAULT_DIR`, `STATE_DIR`, `CONFIG_DIR`, `BACKUP_DIR` | Direct Node paths. Compose sets the parent directory and mounts its four children.                                                                                                                  |
| `TRUSTED_PROXIES`                                                | Comma-separated proxy IP addresses or narrow CIDRs. Empty by default. Trust only the immediate managed hops.                                                                                        |
| `ALLOWED_ORIGINS`                                                | Optional exact application origins. Includes the public origin automatically. Additional origins expand access to authenticated API data. Prefer leaving blank.                                     |
| `BACKUP_INTERVAL_HOURS`, `BACKUP_RETENTION`                      | Default 24 hours, 14 successful local ZIPs per vault. Interval 0 disables the scheduler, retention 2–365. Manual snapshots count toward retention.                                                  |
| `SETUP_KEY`, `TOKEN_KEY`                                         | Direct server overrides for generated secrets. Use the generated files unless arranging protected key injection. Rotating the encryption key without migrating credentials prevents token recovery. |
| `HOSTED_CLOUD` and provider registrations                        | See [cloud setup](CLOUD.md). Leave hosted sign-in off for a private server.                                                                                                                         |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`            | Optional identity provider for local users. See below.                                                                                                                                              |
| `MCP_ISSUER`, `MCP_RESOURCE`, `MCP_JWKS`                         | Optional AI resource server. Leave all three blank to disable it. See [MCP](MCP.md).                                                                                                                |

## Private network and HTTPS

Serve Notive at the root of a dedicated origin. Use a trusted certificate for the LAN hostname. For private use, route only your devices through a private VPN such as Tailscale, or limit the reverse proxy to trusted networks. With Caddy start from the [example](../deploy/Caddyfile) and replace its hostnames and addresses. In Nginx Proxy Manager or Traefik, preserve the Host header, set the forwarded scheme to HTTPS, replace spoofable forwarded headers, constrain the trusted proxy list and proxy the whole app at the private hostname. Allow at least 96 MiB per file plus request overhead and sufficient timeout for slow transfers. Do not cache responses from `/api/`, `/mcp` or callbacks. Disable request-body and query-string logging on sensitive routes. No WebSocket upgrade is required. Keep MCP responses unbuffered.

An HTTPS site uses an HttpOnly Secure host-only session cookie for 12 hours. SameSite is Lax by default. Enabling other allowed origins over HTTPS changes it to None, subject to browser third-party cookie policy. Storage and OIDC redirects must originate from the app on its own server. If a connection fails, check exact scheme, host, port, forwarding trust and browser cookie policy. Keep authentication enabled.

A separate external hostname can forward only the MCP and metadata routes using the [Nginx example](../deploy/nginx-mcp.conf). On Cloudflare Tunnel use those exact routes plus a final 404 rule. Keep the app origin private and unreachable on that hostname. An interactive access gateway can interfere with machine OAuth clients. Verify support before enabling an external integration.

## Optional OpenID Connect

Create a separate confidential web client with the exact redirect `https://your-host/api/v1/auth/oidc/callback`. Configure standard [OIDC discovery](https://openid.net/specs/openid-connect-discovery-1_0.html), authorization code flow, S256 PKCE, an HTTPS JWKS endpoint and RS256 ID tokens. Set all three OIDC environment variables, restart and sign in locally first. In account management link the identity using the local password. The callback checks issuer, audience, signature, state, nonce, browser binding and subject. The `openid` scope suffices. There is no email-based automatic linking or self-enrolment. Keep the local password available for recovery. Unlinking invalidates prior sessions. Test on your own issuer before relying on it.

Account deletion requires recent authentication, confirmation and an exact list of owned vaults. Local account removal requires a replacement administrator and explicit ownership transfer. Deleting an account removes server access and stored credentials. Review and revoke external provider access separately. Local device replicas and provider files require separate management.

## Backup and restore drill

1. On the server vault open its backup controls. Create and download a snapshot. Check status in the app. Periodic checks run independently of any browser, at intervals up to five minutes. The scheduler creates a copy when due.
2. The ZIP contains active files, folders and a versioned path and SHA-256 manifest. Server snapshots currently accept up to 59,000 entries and 490 MiB of source content, subject to per-file and ZIP limits. Concurrent edits, an unexpected empty source after earlier backups, failed verification or storage errors stop backup. Retry when idle. Account records, grants, deleted files and historical revisions require a full volume backup.
3. Choose restore, give a new name and compare the result with the original. Restore verifies the archive and written files in a separate vault. A cloud copy is another independent ZIP. Download that ZIP and import into a new vault to recover it. The app does not prune remote copies. Plan storage separately.
4. Periodically export all four volumes and the deployment configuration to protected, encrypted, independent storage. Stop writes and run `docker compose stop` before a cold copy. Include any WAL files. Start with `docker compose up -d` after copying. Also keep recent device exports for pending offline work.
5. Rehearse disaster recovery on an isolated host with fresh volumes, the same server version, no external access and cloud jobs disabled. Restore all four at the same point in time, including configuration keys. Compare checksums, permissions, readiness, account access, notes, attachments and a test restore before admitting clients. Keep the prior copy until reconciliation succeeds. Never overwrite the only remaining copy.

### Cold backup of the standard Compose project

From the checkout, with the original project settings and a unique path on protected storage, stop the service before taking a copy. This archive includes key material and account data. Keep it encrypted at rest. Never attach it to an issue.

```sh
docker compose stop vault
bash deploy/volumes.sh save /protected/notive-before-upgrade.tar
docker compose up -d --wait
```

Restore on an isolated Linux host with the same image and an unused project name, empty volumes and free port. Disable outbound provider traffic during recovery. Keep the checksum beside the TAR. The helper checks it and refuses nonempty volumes. Use a fresh shell with the test project settings.

```sh
export COMPOSE_PROJECT_NAME=notive-recovery
export BACKUP_INTERVAL_HOURS=0
export FOLIO_PORT=14180
export PUBLIC_ORIGIN=http://localhost:14180
bash deploy/volumes.sh restore /protected/notive-before-upgrade.tar
docker compose up -d --no-build --wait
curl --fail http://localhost:14180/readyz
```

Inspect sign-in, snapshot restoration and exported bytes. If keys are mounted separately, also restore the matching protected secret store. See [dedicated HTTPS backup](HOSTED.md) for that profile. Keep the old project offline if the new one becomes primary. Never run two writers against the same state.

## Updates and monitoring

Back up all volumes first. Verify the new source and dependency advisories, test on a cloned deployment, then rebuild and run `docker compose up -d`. The single process migrates older SQLite schemas at startup and refuses an unknown newer schema. Check `docker compose ps` and redacted application logs. For rollback, restore the prior image and matching pre-upgrade volume set together. Preserve any new edits separately. Avoid volume-deleting Compose options.

Use `/livez`, `/readyz` and `/version` for private monitoring such as Uptime Kuma. Readiness checks the database and volume availability. It does not prove that backups are current or the disk can accept more data. Authenticated `/api/v1/status` gives uptime, RSS, backup failure count and available integrations. Monitor disk space, snapshot age and restore success separately. Large archives are buffered in memory. Allow headroom and measure with your own vault before setting hard resource limits.

## Transfer staging

Upload parts from browsers are temporarily persisted in the state volume for files of at least 4 MiB. They use AES-GCM and expire after one hour. A sweep runs on startup, on session creation and every five minutes. Encrypted remnants can persist in SQLite free pages, journals and cold backups. Reserve space for up to 1 GiB of concurrent transfers plus database overhead. The process still needs enough memory for two complete file assemblies, data verification and snapshot creation. A logged cleanup failure needs operator attention. See [transfer details](API.md#resumable-transfers).
