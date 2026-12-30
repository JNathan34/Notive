<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/mark-dark.png">
    <img src="apps/web/public/mark-light.png" width="80" alt="">
  </picture>
</p>
<h1 align="center">Notive</h1>
<p align="center"><strong>Write offline. Link your notes. Keep your Markdown.</strong></p>
<p align="center">
  <a href="https://notive.plexpoint.uk/app/">Open Notive</a> ·
  <a href="https://notive.plexpoint.uk/">Website</a> ·
  <a href="https://notive.plexpoint.uk/welcome/download/">Download test builds</a> ·
  <a href="docs/GUIDE.md">User guide</a> ·
  <a href="docs/HOSTING.md">Self-host</a> ·
  <a href="docs/RELEASE.md">Release status</a>
</p>
<p align="center">
  <a href="https://github.com/JNathan34/Notive/actions/workflows/verify.yml"><img src="https://github.com/JNathan34/Notive/actions/workflows/verify.yml/badge.svg?branch=main" alt="Latest Verify workflow run"></a>
  <a href="https://github.com/JNathan34/Notive/actions/workflows/mobile.yml"><img src="https://github.com/JNathan34/Notive/actions/workflows/mobile.yml/badge.svg?branch=main" alt="Latest Android workflow run"></a>
</p>

Notive keeps notes, attachments and canvases together in a vault. Type `[[Water quality]]` in a field journal, follow the link to your measurements and see every other note that refers to them. Work without an account, then export ordinary files when you want to take them elsewhere.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/night.jpg">
  <img src="docs/screenshots/reading.jpg" alt="A wetland survey in Notive, with a field checklist, folder tree, outline and six backlinks">
</picture>

_The Field atlas sample in the running app. [Download the notebook](https://notive.plexpoint.uk/welcome/media/Field-atlas.zip) to explore 48 linked notes, an attachment and a canvas._

## Try it in a minute

1. [Open the web app](https://notive.plexpoint.uk/app/). Choose **Create a local vault** for a blank start or **Import an existing vault → Choose ZIP** for the sample.
2. Open **Wetland survey**, follow **October log** and use the backlinks to return. Switch between **Source**, **Edit** and **Read**. Press Ctrl+K to find a note or a command.
3. Wait for **Ready offline**. In a supported browser use the install command and reopen the app offline.
4. Choose **Export vault** to save a ZIP outside the app. Keep an independent copy. Clearing browser or app data can erase a local vault.

[Sign in to Notive](https://notive.plexpoint.uk/app/#account) with a passkey, Google Drive, OneDrive or Dropbox. To link a new provider to an existing account, sign in to that account first. Local vaults stay on this device until you export or copy them. For a private synced vault use the [Docker server](#run-your-own-server).

**Already installed?** On Windows and Android, use **Updates** on the welcome screen or **Settings → Check for updates**. See [updating Notive](docs/UPDATES.md) for the first upgrade, optional daily reminders and offline installation.

## Inside a vault

| [Explore links](docs/screenshots/graph.jpg)                                | [Plan a project](docs/screenshots/canvas.jpg)                                 |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![The sample notebook graph in light mode](docs/screenshots/graph.jpg)     | ![Fieldwork cards arranged on a canvas](docs/screenshots/canvas.jpg)          |
| Open neighbours, follow links and spot disconnected notes.                 | Arrange Markdown files and text cards on a portable JSON Canvas.              |
| [Write and revise](docs/screenshots/writing.jpg)                           | [See what is due](docs/screenshots/tasks.jpg)                                 |
| ![Editing a field note with live formatting](docs/screenshots/writing.jpg) | ![Tasks collected from linked Markdown files](docs/screenshots/tasks.jpg)     |
| Edit Markdown, add files and revisit an earlier version.                   | Gather checkboxes across the vault, use templates and plan from the calendar. |

<details>
<summary><strong>See the installed Windows app and Android emulator</strong></summary>

![Windows split view with Markdown and a reader](docs/screenshots/Notive-Windows-Split.png)

_The Windows x64 application in WebView2. [See the reader and note details](docs/screenshots/Notive-Windows.png)._

<p align="center">
  <img width="23%" alt="Island journal on Android" src="docs/screenshots/android/01-journal.jpg">
  <img width="23%" alt="Android graph view" src="docs/screenshots/android/02-graph.jpg">
  <img width="23%" alt="Android search results" src="docs/screenshots/android/03-search.jpg">
  <img width="23%" alt="Android task list" src="docs/screenshots/android/04-tasks.jpg">
</p>

_Android 16 emulator captures from [69757d5](https://github.com/JNathan34/Notive/actions/runs/49007802946). All screenshots show synthetic notes in the real applications._

</details>

## Availability

**0.1.0 · build 3 · 20 December 2026.** The [test builds](https://notive.plexpoint.uk/welcome/download/) are available without an account. Check the signing information and SHA-256 values before installing. The Windows installers are unsigned and the Android test app uses a test key with debugging enabled. Start with sample notes. The source is public for inspection. Server images and separate review packages remain private.

| Edition               | Get started                                                                                         | Evidence                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser and PWA       | [Open](https://notive.plexpoint.uk/app/) · [Install](https://notive.plexpoint.uk/welcome/download/) | [Live HTTPS](docs/CLOUDFLARE.md). Local installation, offline restart, recovery and update passed in Chrome, Edge and Chromium on Windows.             |
| Windows x64           | [Install the x64 test build](apps/desktop/README.md)                                                | Installed and upgraded on Windows 11. The window controls follow the theme. Signed update records, unsigned installer.                                 |
| Windows ARM64         | [Install the Arm test build](apps/desktop/README.md)                                                | Cross-built. Runtime testing deferred by the owner. Unsigned installer.                                                                                |
| Android               | [Install the review APK](docs/MOBILE.md)                                                            | Android 16 emulator passed offline editing, document round trips, update handoff and an in-place upgrade. Galaxy and Pixel hardware tests remain open. |
| Docker                | [Private server](docs/HOSTING.md) · [ZimaOS](docs/HOSTING.md#zimaos)                                | Real Docker on Linux AMD64 and ARM64. Setup, restart, migration, restore, rollback and HTTPS passed. [Test environments](docs/VALIDATION.md).          |
| Optional portable app | [Run the launcher or extracted ZIP](docs/PORTABLE.md)                                               | Both loopback servers and their offline Chromium reloads verified with Node 26.                                                                        |

The badges link to the latest completed workflow runs. Subsequent checks use local tools. Check the [evidence log](PROGRESS.md) for exact revisions and remaining tests. Before installing a private build, use the [offline file checker](docs/RELEASE.md#offline-review-folder), compare the [private checksums](docs/review-0.1.0.sha256), export existing vaults and read its platform guide.

## Run your own server

With the review folder, follow [the supplied image instructions](docs/HOSTING.md#start-a-supplied-private-image). Both Linux architectures include a compressed image, locked Compose configuration and backup helper.

To build from source, use a fresh checkout on a Docker host with Compose and an unused loopback port 4180. Check for an existing `folio` project or data volumes before starting. For an existing deployment use the [backup and upgrade instructions](docs/HOSTING.md#backup-and-restore-drill).

```sh
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec vault cat /data/config/setup.key
```

Read the setup key in a private terminal. Open <http://localhost:4180> on that machine, select **Self-hosted server** and create the first administrator. Protect the key like a password. Configure [private HTTPS](docs/HOSTING.md#private-network-and-https) before using another device.

### Storage and access

- **One primary location per vault.** Local, device folder and private server modes keep separate working copies. Review conflicts before overwriting. Copy into a new destination, compare the files and activate it explicitly. Keep the original for recovery.
- **Optional Notive account.** [Use a passkey](docs/GUIDE.md#your-notive-account) to sign in on an enabled service. The account can identify your devices without copying local notes to a server.
- **Optional cloud storage.** [Real file tests](docs/CLOUD.md#public-service-results) passed with Google Drive, personal OneDrive and Dropbox on the shared service. Dropbox limits preview enrolment. The [work or school trial](docs/CLOUD.md#work-or-school-onedrive) stopped at Microsoft’s administrator approval screen. The service processes file contents during sync. Keep an independent backup.
- **Optional MCP.** [Connect a client](docs/MCP.md) over STDIO or an independently secured HTTPS resource. Grant access by vault and folder. Review a proposed edit, check the audit record and undo an eligible change. The editor needs no model account.

## Build from source

Use Node 26 and the locked dependencies. The repository retains its original `folio` name and compatible storage identifiers.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run preview
```

[Open the local app](http://127.0.0.1:4173/) or the [local website](http://127.0.0.1:4173/welcome/). For hot reload use `npm run dev`. For the full local API use `npm start` after building. See [contributing](CONTRIBUTING.md) for tests and the independent Windows, Android and Cloudflare toolchains.

| For users                                                                                                     | For operators                     | For contributors                                                    |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------- |
| [Guide and recovery](docs/GUIDE.md)                                                                           | [Private Docker](docs/HOSTING.md) | [Architecture](docs/ARCHITECTURE.md)                                |
| [Install and update](https://notive.plexpoint.uk/welcome/download/)                                           | [Cloudflare](docs/CLOUDFLARE.md)  | [API](docs/API.md) · [Dependencies](docs/DEPENDENCIES.md)           |
| [Support](https://notive.plexpoint.uk/welcome/support/)                                                       | [Dedicated HTTPS](docs/HOSTED.md) | [Validation](docs/VALIDATION.md) · [Brand assets](docs/BRANDING.md) |
| [Privacy](https://notive.plexpoint.uk/welcome/privacy/) · [Terms](https://notive.plexpoint.uk/welcome/terms/) | [Security reporting](SECURITY.md) | [Changes](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md)                |

## Licence

The source is public for inspection. There is no project-wide [software licence](docs/LICENSE-OPTIONS.md) granting general reuse. Dependencies and assets with separate notices retain their own terms.
