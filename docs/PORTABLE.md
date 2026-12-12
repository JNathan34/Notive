# Folio portable local build

This private development build contains a precompiled local web app, an offline cache manifest, bundled fonts and a small Node HTTP server. It can be tried with no package installation. It uses the same application source as the full repository, bundled with esbuild-wasm for this preview.

## Open the one-file build

Save the complete launcher code block as `folio.mjs` using a plain text editor. With Node 26 installed, run `node folio.mjs --verify` to check the ZIP checksum and decode the assets without opening a port. Run `node folio.mjs` to perform the same check and serve Folio at http://127.0.0.1:4173. That file contains the precompiled build and starts the loopback server in memory. It does not write project files to disk. Use the same browser profile on future visits.

Open http://127.0.0.1:4173/folio-local.zip to save the original portable ZIP and http://127.0.0.1:4173/THIRD-PARTY-NOTICES.txt for the bundled software notices. This download contains the application only. Use **Export vault** in the workspace to save your own notes. The launcher validates embedded bytes against its included checksum. Only run code obtained from a trusted source.

## Get the source from a combined package

The combined R5 file includes the full repository. Run `node folio.mjs --source` from a fresh directory to write the source ZIP and Git bundle inside `Folio-R5`. This mode exits without listening. The `--verify` flag alone checks all three embedded archives without writing. Each output uses a new name and no network transfer. The smaller launchers produced by `scripts/make-launcher.ts` carry the application only. See [source setup](../README.md#open-the-source-package).

## Open the extracted build

1. Install Node 26 if necessary.
2. Extract the full ZIP to a fresh directory on your computer.
3. Open a terminal in that directory. Run `node scripts/serve.mjs`.
4. Visit http://127.0.0.1:4173 in a current browser. Choose **Create a local vault**. To try an existing vault, import a separate folder or ZIP. Originals are never modified during import.
5. Create a note and try typing `[[An idea]]`. Open it in reading mode, click the link and create the second note. Graph shows the connection. Use Ctrl K or Command K to find notes and commands.
6. Export a ZIP after creating or editing important notes. Keep an independent copy away from this computer.
7. Stop the local server with Ctrl C when finished. Return to the same address and browser profile next time.

## Data and access

Local notes are browser data for exactly this origin. They do not reside inside the downloaded project or the app cache. Clearing the browser, changing profiles or changing ports can remove or hide them. The ZIP contains ordinary Markdown and attachments. No account, cloud or AI subscription is needed.

This launcher binds to loopback only. It does not provide provider sign-in, an OAuth broker, remote storage, authentication or an MCP process. Use the separate source archive for the full server and MCP modules. Connecting to an existing server can require explicit cross-origin permission and browser support for cookies. Prefer opening the app on the server's own HTTPS origin.

## Verification

This is an experimental private build. The application and shared modules were exercised in Chromium. The Node launcher and installed service worker still need verification on a Node host. Use only disposable data until you have verified backup and restore in your environment. The source project includes a launcher generator. From that root, use `node scripts/make-launcher.ts path/to/folio-local.zip folio.mjs` on a trusted portable package. It requires a new output name and does not overwrite an existing file. The archive contains SHA256SUMS and third-party notices. No permanent licence is selected.
