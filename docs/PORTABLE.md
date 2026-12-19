# Notive portable edition

For an ordinary installation open the [web app](https://notive.plexpoint.uk/app/), wait for **Ready offline** and use the browser's install command. The Windows and Android installers also include the app. These paths require no Node installation. The optional portable package below is for running a separate local copy on a computer with Node.js 26.

## Start from a trusted private delivery

1. Compare the download with the SHA-256 list provided by the owner. In PowerShell use `Get-FileHash .\Notive-0.1.0.mjs`. The embedded digest catches a damaged archive. It cannot establish the authenticity of the surrounding program.
2. Choose **one** of the options below. Use an unused browser profile for testing. Before upgrading an old Folio copy in place, open it and export each vault to a separate drive.
3. Visit <http://127.0.0.1:4173/> and wait for **Ready offline**. Read the [local guide](http://127.0.0.1:4173/welcome/help/) while the server runs. Use **Create a local vault** or import a copy of a ZIP or folder. For a disposable example use the [sample notebook](http://127.0.0.1:4173/welcome/media/Field-atlas.zip).
4. Edit a note, switch to **Read** and wait for saving to finish. Try `[[An idea]]` and follow the link to write a second note. Open Graph to see their connection. Use Ctrl+K to find notes or commands.
5. Choose **Export vault**, keep a copy elsewhere and practise importing into a fresh vault. Compare important files and attachments before replacing a previous backup. Close the browser and stop the server with Ctrl+C.

### One-file launcher

Run these in the folder containing the file.

```sh
node Notive-0.1.0.mjs --verify
node Notive-0.1.0.mjs
```

The first command verifies the archive without starting a server. The second decodes it in memory and listens only on loopback. It offers the embedded [app ZIP](http://127.0.0.1:4173/Notive-local.zip), the legacy `/folio-local.zip` alias and the [notices](http://127.0.0.1:4173/THIRD-PARTY-NOTICES.txt). These downloads contain only software and example material. Use **Export vault** for your own files.

### Extracted ZIP

Extract `Notive-0.1.0-local.zip` to a fresh directory. From that directory run `node scripts/serve.mjs`. There is no dependency install or build step. The instructions and notices are in the extracted root. The extracted server does not serve the enclosing ZIP.

## Where your notes live

The same browser profile, scheme, host and port reopen the same browser database. Using localhost, a different port or a new profile can make an existing vault appear absent. If 4173 is in use, stop your earlier preview or set `FOLIO_PREVIEW_PORT` to a free port between 1024 and 65535 and record the address. Never serve untrusted software on the same origin. Clearing site data can permanently erase a local vault. Browser storage persistence reduces eviction risk but cannot replace an independent export. See [recovery](GUIDE.md).

This distribution contains the offline app, fonts, help pages, sample vault and notices. There is no remote API, stored provider credential, account service or MCP process. To use a private server, open its HTTPS origin. The previous combined R5 `folio.mjs` included a historical source extractor. It is unchanged. The new launcher carries the web distribution only. Get [current source](../README.md) separately.

## Open an earlier Folio vault

1. Run the original launcher first. Export every vault to its own ZIP. Keep the launcher and those backups in a separate location. Check the backups by restoring into a fresh browser profile.
2. Stop the original launcher. Run the verified Notive launcher in its own directory. Open the original loopback address in the same browser profile. Leave the server running until the update finishes downloading. An old tab can keep showing Folio until all windows at that address close.
3. Close the app and its other tabs, reopen the same address and check that the title says Notive. Inspect a note, a link and an attachment. Wait for **Ready offline**, export another ZIP and keep both generations until you have checked them.
4. If a vault appears missing, stop before creating or replacing anything. Check the browser profile, address and port. To recover into a new profile, choose **Import an existing vault → Choose ZIP** and select the backup. Check for **Backup verified** before importing a Notive or R5 vault export. A general Markdown ZIP may have no verification manifest.

The [R5 compatibility check](VALIDATION.md#folio-r5-portable-upgrade) exercised the original launcher on an isolated loopback address. Changing the product name leaves existing browser storage identifiers in place. The public website, the portable server and the native apps have separate stores.

## Build and verify

With a clean Node 26 checkout, install the locked dependencies, build the production site and app, then package and test both forms.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npx --no-install playwright install chromium
npm run pack:local
npm run check:portable
```

Both package commands accept `-- path/to/fresh-directory` and otherwise use `.private-build/Portable`. A different file at the destination stops packaging. Matching output can be rechecked. A fixed ZIP date, stable path order and dedicated service worker cache keep the portable copy reproducible for a given build. The test verifies both checksum manifests, extracts in a fresh temporary directory, checks the launcher and both loopback servers, rejects wrong hostnames, API and write requests, checks the sample and downloads, then reloads offline in Chromium. To wrap an existing trusted archive use `node scripts/make-launcher.ts path/to/archive.zip new-launcher.mjs` with a fresh output name.
