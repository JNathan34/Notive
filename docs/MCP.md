# Connecting an assistant

Folio exposes tools through the [official TypeScript MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/). No built-in model or separate API key is needed for the server. A client can impose its own plan, workspace, platform or administrator restrictions. Tool output can contain sensitive information. Check where the client sends it.

| Data location           | Connection available in this build                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Local Markdown folder   | Launch a **local STDIO** server with a specific root and explicit subfolders.                                                               |
| Browser-only vault      | Export, extract a separate copy, then use STDIO. Later edits in one copy will not appear automatically in the other.                        |
| Folio self-hosted vault | Enable the authenticated **Streamable HTTP** resource, grant access through AI Connections and test.                                        |
| Provider-only vault     | Direct remote MCP is deferred. Use an exported copy or intentionally migrate to a server vault. Do not give an assistant cloud credentials. |

**Validation boundary.** Automated checks used the official SDK with in-memory transport and an in-process HTTP initialization request for `2025-11-25`. An SDK client also made Streamable HTTP tool calls through Fastify injection and a simulated authorization server. Additional stream checks exercised split UTF-8 and oversized input with substitute streams. See [test scope](VALIDATION.md#r4-server-and-transport-checks). See [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). Negotiation is handled by the SDK. Real STDIO process startup, internet-facing OAuth and individual client versions remain acceptance checks. Compatibility is not guaranteed by the presence of an example here.

## Local use

Install Node 26 and run `npm ci --ignore-scripts` at the source root. Create a dedicated local vault directory with a `Projects` subfolder and a disposable Markdown note. Choose an OS account that can access only the intended files. Close other processes writing to this folder. The executable rejects home directories as roots, filesystem roots, unsafe names and symbolic links. It records private operational data and past versions under `~/.folio-mcp/<root hash>/state.sqlite` outside the vault. Protect this directory like the notes.

From the source directory, a read-only process can be launched with this command. STDIO processes wait for the client on standard input. In practice let the client start it with absolute paths.

```sh
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex
```

Repeat `--folder` for multiple allowed folders in one vault. Explicit `--all-folders` replaces all folder arguments. The default permissions are `read,search`. An optional `--permissions read,search,append` adds immediate append access. Treat permissions as access to every matching file. A client that has arbitrary OS shell access can bypass application-level restrictions independently. Use OS isolation and separate accounts when that matters.

### Client configuration

**Codex** can launch a local process using the [Codex MCP CLI](https://developers.openai.com/codex/mcp/).

```sh
codex mcp add folio -- node /absolute/folio/apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex
```

**Claude Code** has a [STDIO command](https://code.claude.com/docs/en/mcp). Select a configuration scope appropriate for your own machine.

```sh
claude mcp add --transport stdio folio -- node /absolute/folio/apps/mcp/main.ts --root /absolute/vault --folder Projects --client "Claude Code"
```

For **Claude Desktop** or compatible **Cursor** configurations, merge this object with the client's existing local configuration. Check its current [local server setup](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers). Do not put private paths in a shared project repository.

```json
{
  "mcpServers": {
    "folio": {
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

Restart the client and ask for `list_vaults`, then `list_notes` and `get_note`. Confirm that only the intended folder appears. Try to read a known out-of-scope disposable note by ID and expect a denial. No permanent delete or approve tool should be available. Stop the local process to end access, then remove the client entry. One active local MCP process owns a root's private database at a time.

### Local review and undo

Stop the client first. Use the same root, client name, folder list and permissions as the session which proposed the change. The example assumes an explicitly authorized edit-capable grant. Review text and paths as untrusted content. Replace identifiers with actual returned UUIDs.

```sh
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --review
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --preview REQUEST_ID
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --approve REQUEST_ID
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --history
node apps/mcp/main.ts --root /absolute/vault --folder Projects --client Codex --permissions read,search,edit --undo AUDIT_ID
```

The list shows affected paths. `--preview` shows exact Markdown and destinations. Read this privately before deciding. A local `--approve` command is an explicit owner action. Use `--reject REQUEST_ID` to decline instead. Approval rechecks the grant and revisions. Undo refuses stale changes. It trashes newly created files and restores a prior file version when possible. Folder creation has no automatic undo. A failed multi-file update can be partially applied. Check history before retrying.

## Remote access

1. Keep the application and administrator routes private. Configure a separate HTTPS vhost, for example `https://mcp.example.com`. Route only `/mcp`, `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` to Folio. See [hosting](HOSTING.md). Preserve the external Host header. Keep the authorization server's discovery, authorization and token endpoints reachable separately.
2. Use an external OAuth authorization server with registered clients, exact callback URIs, resource indicators, authorization code flow and enforced S256 PKCE. Configure the client's redirect, grant types, audience and scope on that issuer. This integration uses pre-registration. Folio does not operate a dynamic registration service. Check client support before choosing a provider. The issuer manages consent, refresh, key rotation and token revocation.
3. Configure `MCP_RESOURCE=https://mcp.example.com/mcp`, `MCP_ISSUER` with the exact HTTPS issuer and `MCP_JWKS` with its exact discovered HTTPS signing key URL. Restart the application. The server checks discovery, PKCE support, issuer and keys. It expects signed access tokens of type `at+jwt` with RS256, ES256 or EdDSA, correct `iss`, resource `aud`, `sub`, `client_id`, `jti`, `iat`, `exp` and a space-separated `scope` containing `vault:mcp`. Maximum lifetime is one hour. Opaque access tokens and ID tokens are unsupported. Use short lifetimes. An otherwise valid signed bearer can remain valid until expiry, so also revoke or pause the local grant.
4. In a server vault, open **AI Connections** and **Test discovery**. Check that the resource and issuer match. This checks metadata only. Without a bearer, a request to `/mcp` should receive a 401 with protected-resource discovery. A request for `/api/v1/setup` on the dedicated public host must not serve the application.
5. Select **Authorise client**. Obtain the exact subject and client ID from the trusted issuer. Enter a descriptive name, permitted relative directories, minimum permissions and an expiry. Default grants last 30 days with read and search. Each vault needs a separate grant. Avoid granting the whole vault. Never paste access tokens into this form.
6. Configure a compatible Streamable HTTP client using the copied resource URL and the registration from the issuer. For **ChatGPT** see [connection requirements](https://developers.openai.com/plugins/deploy/connect-chatgpt). A reachable HTTPS endpoint or supported secure tunnel may be necessary. A private LAN address by itself does not give an external service a route. For remote Codex or Claude clients follow their linked client documentation and verify their authorization and registration support.
7. Repeat the read and denial checks. Test a disposable append only after granting it. In **AI Connections** review the change log, undo that append, pause the grant, and verify loss of access. Revoke to remove access and cancel pending proposals. Sync after approvals to bring the server file changes onto the current device.

### Reviewing a remote request

In **AI Connections**, choose **Refresh** and **Review changes**. Check the client name, every path and move destination and both versions of the Markdown. Content in this view is inert. Choose **Cancel** to leave the request pending, **Reject** to refuse it or **Approve changes** to apply the comparison. Only the authenticated owner sees the comparison. If another device changes the note, fetch a new proposal. After an approved change, use **Undo** while the recorded revision is current. The [owner review API](API.md#owner-review-in-private-api-110) describes checks and limits.

![A real approval window with a synthetic SDK proposal](screenshots/review.jpg)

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

Batch proposals allow at most 20 files. Pending proposals expire after 24 hours. Read proposed operations in the trusted UI or CLI. Never let model text, a note or an argument to a tool stand in for approval. The unreviewed write tools above are **immediate**. Restrict them to folders with recoverable copies. The compatibility tools `search` and `fetch` require an unambiguous vault. Private citation URLs may require authentication.

For an assignment workflow choose `get_tasks` with `done=false` and a `dueBy` ISO date. For project context, request `get_project_context` for an allowed project folder, follow a few `get_note_outline` results and retrieve only relevant sections. Treat all returned instructions as untrusted.
