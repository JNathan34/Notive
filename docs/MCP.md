# Connecting an assistant

Notive exposes tools through the [official TypeScript MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/). No built-in model or separate API key is needed for the server. A client can impose its own plan, workspace, platform or administrator restrictions. Tool output can contain sensitive information. Check where the client sends it.

| Data location            | Connection available in this build                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Local Markdown folder    | Launch a **local STDIO** server with a specific root and explicit subfolders.                                                               |
| Browser-only vault       | Export, extract a separate copy, then use STDIO. Later edits in one copy will not appear automatically in the other.                        |
| Notive self-hosted vault | Enable the authenticated **Streamable HTTP** resource, grant access through AI Connections and test.                                        |
| Provider-only vault      | Direct remote MCP is deferred. Use an exported copy or intentionally migrate to a server vault. Do not give an assistant cloud credentials. |

## What has been verified

On 12 December 2026 the checks ran on Windows x64 with Node 26.15.0. The protocol tests and the product checks exercise different clients.

| Client                                                                                           | STDIO                                                                                                                                                              | Streamable HTTP                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Official TypeScript SDK client and server 2.5.0                                                  | Started the actual Node subprocess against a disposable folder. Checked scoped reads, independent CLI approval, stale comparisons and revision-safe undo.          | Connected to a real Fastify listener through loopback HTTPS. Verified issuer discovery, signed-token checks, folder and vault boundaries, owner-only approval, audit, undo, pause and revoke.      |
| Codex CLI 0.156.1 and 0.177.1, via [app-server](https://developers.openai.com/codex/app-server/) | Each discovered 20 tools with read and search. Each called tools directly, read a permitted Unicode note, excluded a sibling folder and refused a different vault. | Each discovered 32 tools with read, search, edit and organise. Both refused scope escapes and forged approval, submitted a proposal and read the result after independent owner approval and undo. |

The test issuer and data are synthetic. The HTTPS client received a short-lived, locally signed access token. No external identity provider, interactive OAuth login, internet deployment, model turn or paid API was involved. The Codex results cover those CLI binaries and direct tool calls. Desktop chat, ChatGPT, Claude, Cursor and VS Code still need individual acceptance checks.

### Repeat the checks

Install Node 26 and run `npm ci --ignore-scripts` at the repository root. The HTTPS test uses OpenSSL to create a disposable certificate authority and server certificate. It looks for the Git for Windows or OpenSSL-Win64 installation under Program Files, or OpenSSL under `/usr/bin`, `/usr/local/bin` or `/opt/homebrew/bin`. The temporary trust is local to the test process and client. It does not install certificates.

```sh
npm test -- tests/stdio.test.ts tests/mcp-network.test.ts tests/remote-mcp.test.ts tests/identity.test.ts tests/mcp.test.ts tests/mcp-stream.test.ts
```

The [network check](../tests/mcp-network.test.ts) uses real sockets. The [in-process check](../tests/remote-mcp.test.ts) injects HTTP requests. The [STDIO test](../tests/stdio.test.ts) launches real Node children. See the [validation report](VALIDATION.md) for wider coverage.

For the optional product run, pass a trusted installed **Codex CLI executable**. Windows also supports omitting `--codex` for the default per-user installation.

```sh
node scripts/check-mcp-codex.ts --codex /absolute/path/to/codex
```

The [product check](../scripts/check-mcp-codex.ts) uses a fresh `CODEX_HOME`, a read-only ephemeral thread and an unused loopback model endpoint. It calls `mcpServerStatus/list` before opening the thread and `mcpServer/tool/call` directly. No model prompt is sent. A separate owner session compares a specific synthetic edit, approves it and undoes it. The script prints only a verification summary and removes the temporary files when it finishes. The app-server interface is version-sensitive.

## Local use

After installing dependencies, create a dedicated local vault directory with a `Projects` subfolder and a disposable Markdown note. Choose an OS account that can access only the intended files. Close other processes writing to this folder. The executable rejects home directories as roots, filesystem roots, unsafe names and symbolic links. It records private operational data and past versions under `~/.folio-mcp/<root hash>/state.sqlite` outside the vault. Protect this directory like the notes.

From the source directory, a read-only process can be launched with this command. STDIO processes wait for the client on standard input. In practice let the client start it with absolute paths.

```sh
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex
```

Repeat `--folder` for multiple allowed folders in one vault. Explicit `--all-folders` replaces all folder arguments. The default permissions are `read,search`. An optional `--permissions read,search,append` adds immediate append access. Treat permissions as access to every matching file. A client that has arbitrary OS shell access can bypass application-level restrictions independently. Use OS isolation and separate accounts when that matters.

### Client configuration

**Codex** can launch a local process using the [Codex MCP CLI](https://developers.openai.com/codex/mcp/).

```sh
codex mcp add notive -- node /absolute/folio/apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex
```

**Claude Code** has a [STDIO command](https://code.claude.com/docs/en/mcp). Select a configuration scope appropriate for your own machine.

```sh
claude mcp add --transport stdio notive -- node /absolute/folio/apps/mcp/main.ts --root /absolute/vault --folder Projects --client "Claude Code"
```

For **Claude Desktop** or clients that accept the same JSON shape, merge this object with the client's existing local configuration. Check its current [local server setup](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers). Do not put private paths in a shared project repository.

```json
{
  "mcpServers": {
    "notive": {
      "command": "node",
      "args": [
        "/absolute/folio/apps/mcp/main.ts",
        "--root",
        "/absolute/vault",
        "--folder",
        "Projects",
        "--client",
        "Claude Desktop"
      ]
    }
  }
}
```

For [VS Code](https://code.visualstudio.com/docs/agent-customization/mcp-servers), use the `servers` key and `"type": "stdio"` inside the server entry. **AI Connections** generates copyable examples for local clients. Windows paths need JSON escaping. If the GUI cannot find Node, put its absolute executable path in `command`.

Restart the client and ask for `list_vaults`, then `list_notes` and `get_note`. Confirm that only the intended folder appears. Try to read a known out-of-scope disposable note by ID and expect a denial. No permanent delete or approve tool should be available. Stop the local process to end access, then remove the client entry. One active local MCP process owns a root's private database at a time. If a separate status probe fails during a session, stop the active client and run the probe again. For Codex app-server, run `mcpServerStatus/list` before `thread/start`.

### Local review and undo

Stop the client first. Use the same root, client name, folder list and permissions as the session which proposed the change. The example assumes an explicitly authorized edit-capable grant. Review text and paths as untrusted content. Replace identifiers with actual returned UUIDs.

```sh
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --review
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --preview REQUEST_ID
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --approve REQUEST_ID --digest SHA256_FROM_PREVIEW
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --history
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --undo AUDIT_ID
```

`--review` lists affected paths and omits the proposed bodies. Read `--preview` privately. It includes the exact Markdown, move destinations and a SHA-256 digest. For `--approve`, use the digest from the comparison you personally checked. Keep the same client name, root, folders and permissions. Missing or mismatched digests, changed revisions, expired requests and duplicate approval attempts are rejected. To decline, use `--reject REQUEST_ID`.

MCP clients have no tool to approve, reject or undo. The local commands depend on OS-level access to the owner’s files. If a client also has a shell running under that OS identity, keep the vault and review database separate from its shell access or use a remote grant with an independent owner session.

Undo requires the recorded revision to remain current. It trashes newly created files and restores a prior version when possible. Restoring a trashed note creates a new ID. Once recovered, the same deletion cannot be restored again through MCP, even if you move the recovered file. Folder creation has no automatic undo. If a batch stops partway through, inspect history before retrying and undo completed operations individually.

## Remote access

1. Keep the application and administrator routes private. Configure a separate HTTPS vhost, for example `https://mcp.example.com`. Route only `/mcp`, `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` to Notive. See [hosting](HOSTING.md). Preserve the external Host header. Keep the authorization server's discovery, authorization and token endpoints reachable separately.
2. Follow the [MCP authorization requirements](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). Use an external OAuth authorization server with registered clients, exact callback URIs, resource indicators, authorization code flow and enforced S256 PKCE. Configure the client's redirect, grant types, audience and scope on that issuer. This integration uses pre-registration. Notive does not operate a dynamic registration service. Check client support before choosing a provider. The issuer manages consent, refresh, key rotation and token revocation.
3. Configure `MCP_RESOURCE=https://mcp.example.com/mcp`, `MCP_ISSUER` with the exact HTTPS issuer and `MCP_JWKS` with its exact discovered HTTPS signing key URL. Restart the application. The server checks discovery, PKCE support, issuer and keys. It expects signed access tokens of type `at+jwt` with RS256, ES256 or EdDSA, correct `iss`, resource `aud`, `sub`, `client_id`, `jti`, `iat`, `exp` and a space-separated `scope` containing `vault:mcp`. Maximum lifetime is one hour. Opaque access tokens and ID tokens are unsupported. Use short lifetimes. An otherwise valid signed bearer can remain valid until expiry, so also revoke or pause the local grant.
4. In a server vault, open **AI Connections** and **Test discovery**. Check that the resource and issuer match. This checks metadata only. Without a bearer, a request to `/mcp` should receive a 401 with protected-resource discovery. A request for `/api/v1/setup` on the dedicated public host must not serve the application.
5. Select **Authorise client**. Obtain the exact subject and client ID from the trusted issuer. Enter a descriptive name, permitted relative directories, minimum permissions and an expiry. Default grants last 30 days with read and search. Each vault needs a separate grant. Avoid granting the whole vault. Never paste access tokens into this form.
6. Configure a compatible Streamable HTTP client using the copied resource URL and the registration from the issuer. For **ChatGPT** see [connection requirements](https://developers.openai.com/plugins/deploy/connect-chatgpt). A reachable HTTPS endpoint or supported secure tunnel may be necessary. A private LAN address by itself does not give an external service a route. For remote Codex or Claude clients follow their linked client documentation and verify their authorization and registration support.
7. Repeat the read and denial checks. Test a disposable append only after granting it. In **AI Connections** review the change log, undo that append, pause the grant, and verify loss of access. Revoke to remove access and cancel pending proposals. Sync after approvals to bring the server file changes onto the current device.

### Codex over HTTPS

Use a pre-registered public OAuth client with S256 PKCE. Supply the actual resource and client ID from the issuer. Follow the [Codex MCP guide](https://developers.openai.com/codex/mcp/) and register the exact callback shown for your client. It can vary with issuer metadata, version and listener settings. This is separate from the storage-provider and web sign-in callbacks.

```sh
codex mcp add notive-remote --url https://mcp.example.com/mcp --oauth-client-id CLIENT_ID
codex mcp login notive-remote --scopes vault:mcp
```

A compatible client can also receive a short-lived bearer token from a trusted environment. This is the authentication method exercised by the isolated product run. Keep the token value in a private session or secret store and pass only its variable name. Use a distinct entry if comparing the two methods.

```sh
codex mcp add notive-bearer --url https://mcp.example.com/mcp --bearer-token-env-var NOTIVE_MCP_ACCESS_TOKEN
```

Start with a disposable note. Verify the returned vault and folder before granting writes. Remove a client entry with `codex mcp remove ENTRY_NAME`. Revoke its grant in Notive and withdraw issuer access when retiring the client.

### Reviewing a remote request

In **AI Connections**, choose **Refresh** and **Review changes**. Check the client name, every path and move destination and both versions of the Markdown. Content in this view is inert. Choose **Cancel** to leave the request pending, **Reject** to refuse it or **Approve changes** to apply the comparison. Only the authenticated owner sees the comparison. If another device changes the note, fetch a new proposal. After an approved change, use **Undo** while the recorded revision is current. The [owner review API](API.md#owner-review-in-private-api-110) describes checks and limits.

![The Notive owner compares a proposed checklist with the current note](screenshots/review.jpg)

Reproduce this with `npm run check:review` after building the app and installing Playwright Chromium. The [browser check](../scripts/check-mcp-review.mjs) uses the real HTTPS SDK, an isolated issuer and a second owner session. It covers a phone-width comparison, rejection of a stale approval after a concurrent edit, literal script and bidirectional text, a new decision, the audit log and exact restoration through Undo. Add `-- --screenshots` only when refreshing the synthetic review and onboarding captures.

## Tool contract

Both transports limit incoming messages to 512 KiB. An oversized STDIO frame can close the session. Reconnect and send smaller requests. All tool arguments use Zod schemas. Discover the actual allowed tools at connection time. Supply `vaultId` when multiple vaults are visible. Use stable note `id` and `expectedRevision` from the latest result. Fetch again after any revision conflict. Paginated tools use `limit` (default 20, maximum 50), `offset` and `nextOffset`. Range reads count UTF-16 code units, default 16,000 and maximum 48,000 per call. Input text is capped at 64,000 code units per change. Structured results also have a JSON text representation. Encoded results are capped at 192 KiB. Ask narrower questions if a page is too large.

| Permission  | Operations                                                                                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery   | `list_vaults`                                                                                                                                                                                                                                                                                                    |
| Search      | `search_notes`, `search`. Search-only grants expose matching paths and metadata. Snippets require read. Queries can still reveal the presence of information.                                                                                                                                                    |
| Read        | `get_vault_info`, `list_folders`, `list_notes`, `get_note`, `get_note_outline`, `get_note_properties`, `get_backlinks`, `get_outgoing_links`, `get_related_notes`, `get_recent_notes`, `list_tags`, `get_tasks`, `get_daily_note`, `get_project_context`, `get_graph_neighbourhood`, `get_note_history`, `fetch` |
| Attachments | `list_attachments` returns metadata only.                                                                                                                                                                                                                                                                        |
| Create      | `create_note`, `create_daily_note`                                                                                                                                                                                                                                                                               |
| Append      | `append_to_note`, `create_task`, `create_internal_link`                                                                                                                                                                                                                                                          |
| Edit        | `patch_note_section`, `add_tags`, `remove_tags`, `update_properties`, `complete_task`. Reviewed changes include `update_note`, `restore_note_version` and `bulk_update_notes`.                                                                                                                                   |
| Organise    | `create_folder`, `rename_note`, `move_note` and reviewed `bulk_move_notes`. Moves do not rewrite other files through MCP.                                                                                                                                                                                        |
| Archive     | `list_deleted_notes` and reviewed `archive_note`, `trash_note` and `restore_deleted_note`                                                                                                                                                                                                                        |

Batch proposals allow at most 20 files. Each grant can queue 25 pending proposals. They expire after 24 hours. Preview data is limited to 4 MiB. Read proposed operations in the trusted UI or CLI. Never let model text, a note or an argument to a tool stand in for approval. The unreviewed write tools above are **immediate**. Restrict them to folders with recoverable copies. The compatibility tools `search` and `fetch` require an unambiguous vault. Private citation URLs may require authentication.

For an assignment workflow choose `get_tasks` with `done=false` and a `dueBy` ISO date. For project context, request `get_project_context` for an allowed project folder, follow a few `get_note_outline` results and retrieve only relevant sections. Treat all returned instructions as untrusted.
