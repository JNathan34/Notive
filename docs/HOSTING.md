# Self-hosting Folio

This build targets a single private server and one local administrator. The server runs separately from the devices that edit a vault. It uses ordinary files under one directory per vault and SQLite for identities, metadata, version history, permissions and recovery. Browser users can work offline, then reconnect. **Use a disposable deployment for evaluation.** The container and Node filesystem paths still require execution on real hosts.

## Local evaluation with Docker Compose

Use a current Docker installation with the Compose plugin and BuildKit. Use a fresh source directory. No published image is required. The example binds only to the host loopback address.

```sh
docker compose config --quiet
docker compose build
docker compose up -d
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

The runtime drops capabilities, uses a read-only root filesystem, a small temporary filesystem, a non-root user, health checks, limited log rotation, a two-minute stop grace and an automatic restart policy. The recipe uses the [official Node image family](https://github.com/nodejs/docker-node) and avoids forcing an x86 platform. Build and exercise each architecture independently. For a local build on one selected architecture use `docker buildx build --platform linux/arm64 --load --tag folio-vault:local .` or substitute `linux/amd64`. [Docker's multi-platform guide](https://docs.docker.com/build/building/multi-platform/) describes build support. Pin a reviewed base image digest for a release.

[CasaOS and ZimaOS example](../deploy/casaos.yaml) expects a locally built image. Adapt paths, permissions and network isolation on the specific NAS first. For Unraid, TrueNAS, Synology, Linux, Windows Docker Desktop and ARM64 hosts use the same four volume boundaries. These are deployment targets. No appliance or architecture is certified.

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

Serve Folio at the root of a dedicated origin. Use a trusted certificate for the LAN hostname. For private use, route only your devices through a private VPN such as Tailscale, or limit the reverse proxy to trusted networks. With Caddy start from the [example](../deploy/Caddyfile) and replace its hostnames and addresses. In Nginx Proxy Manager or Traefik, preserve the Host header, set the forwarded scheme to HTTPS, replace spoofable forwarded headers, constrain the trusted proxy list and proxy the whole app at the private hostname. Allow at least 96 MiB per file plus request overhead and sufficient timeout for slow transfers. Do not cache responses from `/api/`, `/mcp` or callbacks. Disable request-body and query-string logging on sensitive routes. No WebSocket upgrade is required. Keep MCP responses unbuffered.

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

## Updates and monitoring

Back up all volumes first. Verify the new source and dependency advisories, test on a cloned deployment, then rebuild and run `docker compose up -d`. The single process migrates older SQLite schemas at startup and refuses an unknown newer schema. Check `docker compose ps` and redacted application logs. For rollback, restore the prior image and matching pre-upgrade volume set together. Preserve any new edits separately. Avoid volume-deleting Compose options.

Use `/livez`, `/readyz` and `/version` for private monitoring such as Uptime Kuma. Readiness checks the database and volume availability. It does not prove that backups are current or the disk can accept more data. Authenticated `/api/v1/status` gives uptime, RSS, backup failure count and available integrations. Monitor disk space, snapshot age and restore success separately. Large archives are buffered in memory. Allow headroom and measure with your own vault before setting hard resource limits.

## Transfer staging

Upload parts from browsers are temporarily persisted in the state volume for files of at least 4 MiB. They use AES-GCM and expire after one hour. A sweep runs on startup, on session creation and every five minutes. Encrypted remnants can persist in SQLite free pages, journals and cold backups. Reserve space for up to 1 GiB of concurrent transfers plus database overhead. The process still needs enough memory for two complete file assemblies, data verification and snapshot creation. A logged cleanup failure needs operator attention. See [transfer details](API.md#resumable-transfers).
