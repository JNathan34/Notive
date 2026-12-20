# Using Notive

[Open the app](https://notive.plexpoint.uk/app/) · [Download a sample vault](https://notive.plexpoint.uk/welcome/media/Field-atlas.zip) · [Help](https://notive.plexpoint.uk/welcome/help/)

## Install and open offline

Open Notive online at least once in a regular browser profile. Wait for **Ready offline** before disconnecting. Use the install icon or **Install** command in a browser that offers it. In Chrome on Android the command can appear under **Add to Home screen**. If the browser only offers a shortcut, check that it can open offline before depending on it. You can work locally without signing in. The shared site also offers Google Drive, personal OneDrive and Dropbox.

For a separate installed application see [Windows x64 and ARM64](../apps/desktop/README.md) or [Android](MOBILE.md). The browser, Windows app and Android app have separate local storage. Use **Export vault** and import a copy to move your notes. Both copies will be independent. For regular multi-device editing, open the same vault on a [private server](HOSTING.md) from each device.

![Choose how to start a vault in Notive](screenshots/onboarding.jpg)

## Your Notive account

A Notive account gives you a profile and a way to recognise your devices. Signing in leaves existing vaults on this device. Keep independent backups and use a separate device profile when you share a computer.

**To sign in with storage**, open [Account](https://notive.plexpoint.uk/app/#account) and choose Google Drive, OneDrive or Dropbox. Your first connection creates a Notive account. If you already have one, sign in with its passkey or a linked provider before adding another one. Each connected provider can sign you back in. Check the selected account on the provider’s own page. Choose the same vault on each device. To move local notes across, create a new empty connected vault and follow the [storage guide](CLOUD.md#how-a-user-connects).

**If Microsoft says you need admin approval**, return without granting consent and ask your work or school IT team to [review Notive](CLOUD.md#work-or-school-onedrive). Keep work files in approved storage. If you cancelled by mistake, choose **Review sign-in** and check the account and permissions before continuing.

**To use a passkey** follow these steps.

1. [Open the account screen](https://notive.plexpoint.uk/app/#account) or choose **Sign in** on the website. In a vault, open **Settings → Notive account**. Choose **Create an account** and enter a display name you recognise. Names can repeat.
2. Accept the passkey prompt in your browser. Your device handles your PIN or biometric check. Notive receives the public part of the passkey. Keep the passkey in a manager you can access again. To return, choose **Sign in with a passkey** and select the right entry for this site.
3. Open **Passkeys and recovery** soon after signing in. Add a second passkey or choose **Get recovery code**. Save it separately in a secure place. The code is shown once and can replace all the passkeys on your account. Replacing the code cancels the old one.
4. In the Windows or Android app, choose **Account → Continue in browser**. Confirm the address and account in your browser. Enter the eight digits from the app and approve this device. Return to the app. Requests expire after ten minutes. Decline any request you did not start.

Lost access? Use a backup passkey or choose **Use a recovery code** in a browser. Recovery creates a new passkey, removes the previous ones, ends other sessions and consumes the code. Make a fresh code. With no working passkey, valid code or linked provider there is no email reset. You can still export a local copy from the original device.

Use **Sign out everywhere** if you lose a device. To remove a passkey, keep another working one first. To delete the profile, export a backup and resolve any pending edits. Sign in again, then choose **Delete account** and type `DELETE ACCOUNT` within five minutes. Delete the corresponding saved entries in your passkey manager too. Your local files and provider files remain. Use separate browser or OS profiles on a shared device.

## Pick the right start

**Create a local vault** stores a new vault in this browser. Give it a name, choose whether to include the starter note and press **Create vault**. The storage permission asks the browser to retain your vault when space runs low. You still need an independent backup.

**Use a folder on this device**, when available, makes the chosen folder the primary location. New notes go there and changes to existing files require review. Pick a dedicated test folder. A browser can ask for renewed permission after restart. Never choose your home directory or the root of a drive. If you want the original to remain untouched, choose **Import an existing vault**.

**Import an existing vault** reads a ZIP archive or local folder into a fresh vault. A folder synced from another application can be used as a source. Review names, counts, skipped entries and compatibility warnings before accepting. A browser file-input directory can omit empty subfolders. Use a ZIP with explicit directory entries when those matter. Keep the original. A verified Notive or earlier Folio export can also be imported to recover a separate copy.

For connected vaults see [cloud setup](CLOUD.md) and [self-hosting](HOSTING.md). Switch vaults using the vault name. Each has separate notes, graph options, saved searches and sync records. A server session can authenticate access to more than one of your vaults. AI access must be granted per vault.

## Write and connect

Use **New note** and choose a name and folder. **Source** shows Markdown punctuation, **Edit** adds live decorations and **Read** shows the rendered document. Select text and use the formatting controls. Drop a file into the editor or paste an image. The note contains a reference to a separate attachment. Loading a note never runs an imported community plugin.

On a phone, tap **Done** next to the formatting controls to return to navigation without leaving the note. In a very short landscape window, tap the text to bring back the formatting controls. Swipe sideways along the controls to reach **Attach files**.

Add up to 32 files at once, each up to 96 MiB and at most 256 MiB combined. **Cancel** stops the read before saving. The attachments and their links go into the original note in one transaction. An edit to that note can stop the transfer, in which case re-open it and try again. Duplicate names get a numeric suffix.

Open an attachment from the file tree. Compatible images, audio and video use local browser decoders. The text viewer shows the first 100,000 bytes. PDFs up to 32 MiB use an on-device, one-page viewer. Use the arrows to change pages, zoom to enlarge type and **Fit** to return to the column width. **Page text** shows extracted text for the current page when available. Scans without a text layer need separate OCR. The viewer omits forms, annotations and external resources. Complex fonts or encoded images can be missing. A password-protected, unsupported, damaged or larger document still has a **Download attachment** button. Open only trusted files in another application.

| Action                      | Keyboard shortcut |
| --------------------------- | ----------------- |
| Search and commands         | Ctrl K            |
| New note                    | Ctrl Shift N      |
| Search the vault            | Ctrl Shift F      |
| Flush local edits           | Ctrl S            |
| Toggle reading and editing  | Ctrl Enter        |
| Leave distraction-free view | Escape            |

Browser or OS shortcuts can take precedence. The visible controls work independently. Wait for the local save indicator before closing the window. A local save and a successful upload are separate events.

Try linking notes with `[[Project overview]]`. Type two opening brackets to see suggestions. Use `[[Project overview#Milestones|Next steps]]` for a heading and a display label, or `![[Map.png]]` for an attachment. Use a full vault-relative destination when two files have similar names. Note details shows backlinks, outgoing links, unresolved targets, related notes, aliases, properties, history and an outline. Create a missing note from a link or review a proposed repair. Inspect the source before accepting a repair. A changed file must be reviewed again.

Properties are optional YAML at the beginning of a note. Keep custom values in the text. A property edit can change the serialization of the edited YAML field. Unsupported Markdown or an unfamiliar extension may remain visible as source text. Rendering supports a subset of Mermaid and some syntax highlighters. Raw arbitrary HTML, scripts and arbitrary remote embeds are not enabled.

```markdown
---
aliases: [Field trip]
tags: [research, planning]
project: alpine
---

# Sampling plans

See [[Weather log]] and [[Equipment#Batteries]].

- [ ] Confirm transport @due(2027-01-20) @priority(high)
- [ ] Check batteries @due(2027-01-22) @repeat(weekly)
```

## Find and explore

| Search                                  | Meaning                                           |
| --------------------------------------- | ------------------------------------------------- |
| `"field trip"`                          | Exact phrase                                      |
| `weather OR rainfall`                   | Either term                                       |
| `(alpine OR coast) AND NOT draft`       | Boolean expression                                |
| `folder:Projects #research`             | A folder name match with that tag                 |
| `file:overview` or `attachment:map.pdf` | Part of a filename                                |
| `property:project=alpine`               | YAML property value                               |
| `after:2026-01-01 before:2027-01-01`    | Modified within this range, with an exclusive end |
| `is:task`, `is:pinned` or `is:orphan`   | Open task, pin or disconnected note               |
| `calender~`                             | Fuzzy word search                                 |

Save queries you use frequently. The graph uses the active vault's link index. Pan to move, zoom to inspect, hover or select a node and open its note. Try local depth, folders, tags, disconnected notes and missing targets. Adjust label density by zooming. The filter settings can be retained per vault. Large layouts group nodes instead of simulating every force.

**Browse graph** lists the nodes in the current graph. Select one and choose **Links here** or **Links from here**. Filter the list by file path and follow a connection to inspect another node. The back arrow returns to the previously selected node. **Show on graph** recentres the map. **Open file** opens the current note or attachment. Unresolved targets lead to the ordinary link-resolution flow.

With keyboard focus on the map, use the arrow keys to cycle through nodes, Home and End to jump, plus and minus to zoom, and zero to fit. Press Space for the list. Enter opens the highlighted note. Changes of selection announce the filename and number of connections.

**Canvas** opens portable [JSON Canvas](https://jsoncanvas.org/spec/1.0/) files. Place cards, groups and links, drag to rearrange and connect items. Undo and redo operate on your current editing session. File version history is separate. A canvas with unsupported content can require another reader. Do not replace a damaged or unfamiliar canvas with an empty one.

## Tasks and planning

Use quick capture for the Inbox. **Tasks** gathers Markdown checkboxes and can filter by folder, completion, due date and text. Open a task's original note to change its label. Dates use `YYYY-MM-DD` and priorities use `high`, `medium` or `low`. An open task can specify `@repeat(daily)`, `@repeat(weekly)` or `@repeat(monthly)` with a due date. Completing it creates the next occurrence in the original note. Monthly recurrence clamps to the last valid day. This is text you control and can edit.

Calendar and planning notes use `Daily Notes/YYYY-MM-DD.md`, `Weekly Notes/YYYY-Www.md` with an ISO week year, and `Monthly Notes/YYYY-MM.md`. In Settings preview a starter template or save a copy to `Templates`. Edit it like a note. Choose a custom template for each planning period. Variables such as `{{title}}`, `{{date}}`, `{{time}}`, `{{vault}}` and `{{folder}}` insert plain text. Variables are never executable.

## Before you leave the network

Check the save indicator and **Sync activity**. A local save protects your edit on this device. Only a completed sync confirms the remote copy. Download any online-only attachments you need, open a few samples while offline, then export a ZIP somewhere outside the browser or app. The first launch and the help pages can require a connection. Installed native builds carry their own app files.

On Android, use **More** for additional actions. Keep Notive in the foreground for large transfers. When you return, wait for reconnection and check pending operations. If a sign-in expires, reconnect the original account and vault. If a folder has disappeared, pause sync and check the provider, mount or permissions. Avoid creating an empty replacement or discarding the local copy.

## Updates

On Windows and Android, choose **Updates** at startup or **Settings → Check for updates**. Use the optional daily check for reminders. Confirm a verified installer only after you have saved and exported important work. See [the test builds](https://notive.plexpoint.uk/welcome/download/) for the first installation. Read [Updating Notive](UPDATES.md) for verified downloads, offline installation and the first upgrade from an older build.

The web app stages an update while you work. Save your changes, export important local files and close **all** Notive windows and tabs for that address. Reopen online, wait for **Ready offline**, then reopen offline as a check. An older client can be asked to update before syncing. Keep its pending data until the new version opens the same vault. Do not clear storage to force the update. Install native updates from the same trusted channel and follow the platform guide before changing editions or signing keys.

## When a save fails

Keep Notive open. A draft may be the only copy of your changes. Do not clear site data, remove the app or switch profiles while a save is pending.

1. Select **Save a copy**. If another file is open, choose **Review file** to confirm which file failed. For several drafts, choose **Save copies** and save each file by name. Choose a location with space, preferably another drive. Check each copy outside Notive.
2. Free space without deleting your vault or browser data. Select **Retry** or **Retry all** and wait for the failed-save message to clear. Check each edited note.
3. Export the whole vault and verify the ZIP. Separate draft files protect the text you were editing. They do not include linked attachments, other notes or vault settings.

If the device has no room even for a copy, leave the note open and free space elsewhere. Closing the app or a forced restart can lose a draft that has never been saved.

## Portability and recovery

- Paths are relative, UTF-8 and Unicode NFC. Collisions after case folding, unsafe separators, Windows device names, trailing dots and other incompatible paths stop the operation. Resolve the conflict on a separate copy. Use ordinary `.md` notes and `.canvas` files. Store other files as attachments.
- Import limits are 60,000 entries, 96 MiB per file and 512 MiB per ZIP and total unpacked size. A new ZIP also needs space for its manifest, which counts as one entry. Leave room for it when working near these limits. If a full export is too large, select **Export folder** for each folder and **Download file** for individual files. Verify each copy and keep the originals until you have checked every part. Separate folder ZIPs preserve their own files but cannot replace a complete backup of vault settings. Available memory or device quotas can lower practical limits. Symlinks and encrypted ZIP entries are rejected. The import report identifies excluded directories such as `.obsidian`, `.git`, `.vault` and `node_modules`. Reinstall trusted plugins separately in any external editor.
- **Export vault** captures the active file tree in a ZIP with a version 1 `.vault/manifest.json` of hashes and selected portable preferences. It excludes sessions, provider keys, AI grants, device handles, working state, trash and previous versions. Download pending online-only attachments first. Extract into a new folder for Obsidian or an ordinary text editor. Re-importing the ZIP confirms integrity against the supplied manifest.
- Use file history to compare and restore a previous revision. Typing history retains up to 80 typing snapshots per file. Recover accidental deletions from Trash. Permanent removal requires explicit confirmation. Recovery copies in device folders are readable under `.vault/recovery`. They are separate from exports.
- **Sync activity** shows pending changes and the last successful update. Use **Preview changes** to inspect a plan without applying it. Recheck the account and primary folder before accepting a mass change. Pause sync and export the local copy when unsure. An approval is tied to the reviewed plan. A changed plan needs fresh review.
- For browser folders, **Sync now**, **Preview changes** and approval read the current contents of every file. This can take time on large folders. Normal background passes reread new or changed items and a rotating sample of cached items. Use a manual check after external tools preserve file dates. Stop an ongoing scan from Sync activity. Changes already committed to storage can still finish.
- For a text conflict, compare each version and accept individual changes or edit the merged draft. Use **Keep both** to retain both sections. Section choices and manual text are saved as drafts. If you close the comparison, reopen it and choose **Load earlier merge draft**. Choose **Save merge** to apply the result. Binary differences create another file. Recover prior content from history if needed. Review the resulting note and sync before disconnecting.
- If local storage is cleared, open the same URL and profile and check the vault switcher first. Recover server and cloud files by reconnecting the original account and vault. Restore a local-only copy from a separate ZIP. No app can recover the only local copy after all site data is erased. Offline edits which never left the device need a recent device backup.
