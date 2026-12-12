# Folio portable local build

This private development build contains a precompiled local web app, an offline cache manifest, bundled fonts and a small Node HTTP server. It can be tried with no package installation. It uses the same application source as the full repository, bundled with esbuild-wasm for this preview.

1. Install Node 26 LTS if necessary.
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

This is an experimental build, not a production release. The application and shared modules were exercised in Chromium. The Node launcher and installed service worker still need verification on a Node host. Use only disposable data until you have verified backup and restore in your environment. The archive contains SHA256SUMS and third-party notices. No permanent licence is selected.
