# obsidian-flash-sync

[![Master unit test coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fgist.githubusercontent.com%2FTheTonyPub%2F26e423a64b46c4ca558901a40f9c9e3d%2Fraw%2Fobsidian-flash-sync-master-lcov-coverage.json)](https://gist.github.com/TheTonyPub/26e423a64b46c4ca558901a40f9c9e3d)
![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/TheTonyPub/obsidian-flash-sync/ci.yml?branch=master&label=master)
![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/TheTonyPub/obsidian-flash-sync/ci.yml?branch=dev&label=dev)
![Stable GitHub Release](https://img.shields.io/github/v/release/TheTonyPub/obsidian-flash-sync)
![Latest release including prereleases](https://img.shields.io/github/v/release/TheTonyPub/obsidian-flash-sync?include_prereleases)
![GitHub License](https://img.shields.io/github/license/TheTonyPub/obsidian-flash-sync)
![GitHub Repo stars](https://img.shields.io/github/stars/TheTonyPub/obsidian-flash-sync)

`flash-sync` is a self-hosted Obsidian plugin that synchronizes vault content through a pre-provisioned NATS JetStream KV bucket over WSS. It is not yet distributed through the Obsidian community plugin catalogue.

Beta testers: follow the [beta tester guide](docs/beta-tester-guide.md) for BRAT installation, `fos` server setup and settings import.

For repository setup, branch rules, PR checks, and the full release cycle, read [CONTRIBUTION.md](CONTRIBUTION.md). Agent development instructions are in [AGENTS.md](AGENTS.md).

## Contents

- [Beta tester guide](docs/beta-tester-guide.md)
- [Prerequisites](#prerequisites)
- [Manual installation from a release](#manual-installation-from-a-release)
- [Build from source (optional)](#build-from-source-optional)
- [Configure an existing vault](#configure-an-existing-vault)
- [S3 is optional](#s3-is-optional)
- [Choose what syncs](#choose-what-syncs)
- [Work together in a shared folder](#work-together-in-a-shared-folder)
- [Check connection](#check-connection)
- [Server bootstrap CLI](#server-bootstrap-cli)
- [Features](#features)

## Prerequisites

- Obsidian 1.11.4 or newer and an existing local vault.
- Node.js 22 and npm only when building the plugin from source.
- A reachable `wss://` NATS endpoint with JetStream enabled. The endpoint must be served through the server's configured domain and valid TLS certificate.
- An existing vault ID, bucket `OBS_<vaultId>_FILES`, and the matching NATS username and password. The server bootstrap administrator creates and manages these; the plugin does not create NATS users or buckets.

## Manual installation from a release

1. Open the [GitHub releases](https://github.com/TheTonyPub/obsidian-flash-sync/releases) and choose a stable release or explicitly published alpha/beta/rc prerelease. Development and unpublished candidate builds are available as CI artifacts from their exact tagged GitHub Actions run; pushing a candidate tag does not publish a Release.
2. Download `main.js` and `manifest.json` from the selected release. For a CI artifact, extract the files inside `install/`; `build-info.json` is build evidence, not an installation file. Both installation files must come from the same build. If that build includes `styles.css`, download it too. Older artifacts may contain installation files directly at their root.
3. Create the plugin folder in the target vault. Replace `/path/to/vault` with the local filesystem path of the vault:

```bash
mkdir -p /path/to/vault/.obsidian/plugins/flash-sync
```

Copy the downloaded files into `/path/to/vault/.obsidian/plugins/flash-sync/`. Keep `main.js`, `manifest.json`, and optional `styles.css` together. GitHub's **Source code (zip)** and **Source code (tar.gz)** are repository snapshots, not ready-to-install plugin packages.

Restart Obsidian. In **Settings → Community plugins**, enable community plugins and then enable **flash-sync**.

## Build from source (optional)

Clone this repository, install dependencies, and build the plugin:

```bash
git clone https://github.com/TheTonyPub/obsidian-flash-sync.git
cd obsidian-flash-sync
npm ci
npm run build:plugin
```

Copy `packages/plugin/dist/main.js` and `packages/plugin/manifest.json` into `.obsidian/plugins/flash-sync/`. Rebuild and copy the files again after source updates. The repository's source archives are also available from each GitHub release, but they still require a local build.

## Configure an existing vault

> [!IMPORTANT]
> Set up the server before configuring the plugin. The server administrator must create the vault's `OBS_<vaultId>_FILES` JetStream KV bucket and issue its vault ID, NATS username, and password. You also need the server's reachable `wss://` URL. Follow the [server bootstrap CLI guide](docs/fos-install.md) to prepare the server and credentials.

Open **Settings → Community plugins → flash-sync**. Settings have three sections: **Sync** (status, conflicts, other devices), **Server** (connection and attachment storage), and **Advanced**. If another device already syncs this vault, select **Paste transfer code** on **Sync** and paste its code. Otherwise select **Set up manually** and enter the provisioned values on **Server**:

- **Vault ID**: the existing vault ID, such as `my_vault`.
- **Server address**: the server URL, for example `wss://sync.example.com`.
- **Username** and **Password**: the credentials assigned to this vault. Obsidian stores the password through its secret storage.

The plugin connects only to the bucket derived from the vault ID: `OBS_<vaultId>_FILES`. Use the exact ID supplied by the server administrator when joining an existing vault. Once the plugin has connected, its vault binding cannot be changed from settings.

## S3 is optional

S3 is optional. Leave **Attachment storage** switched off on **Server** when object storage is not configured; Markdown and other content that fits the inline limit continue to synchronize through NATS. In this mode, images and other files larger than the inline limit are not synchronized.

To enable large-file synchronization, switch on **Attachment storage** and configure all S3 fields: an HTTPS endpoint, bucket, region, access key ID, and secret key. The plugin reports incomplete or failed S3 configuration in its status and does not treat it as a successful large-file connection.

## Choose what syncs

Obsidian shows visible folders such as `venv`, `node_modules` or `__pycache__`, so a vault that also holds code can upload a lot of junk. Under **Advanced → Sync scope** you can control this on each device:

- **Skip common junk** (on by default) ignores `venv`, `node_modules`, `__pycache__`, `.git`, `.DS_Store`, `Thumbs.db` and `*.pyc` in any folder. Folders and files whose names start with a dot are never synced.
- **Patterns** use `.gitignore` syntax: `folder/`, `*.log`, `/top-level-only`, `**/cache`, `!exception`, `# comment`. The last matching line wins, a matched folder covers everything inside it, and matching ignores case.
- **Only sync selected files** flips the list: only paths that match a pattern sync, for example `*.md` and `Attachments/`. With no patterns, nothing syncs.

The scope is stored per device and is not sent to the server, so other devices keep their own rules. A file that falls outside the scope is left as it is on this device and on the server: nothing is deleted, and later edits stop syncing. Changes queued for such a file are held, shown in **Sync** as "held by sync scope", and resume if the file comes back into scope. Files already uploaded stay on the server until you remove them.

## Work together in a shared folder

Several people can work in one folder of their vaults. The folder syncs with a shared vault on your server, while the rest of each vault stays personal.

1. The server administrator creates the shared vault once and adds one member per person, for example `sudo fos vault add --vault-id team --member anna`. Each member gets their own login (`fos-vault-team@anna`), password and invitation link or QR code. See [Shared vaults and members](docs/fos-usage.md#shared-vaults-and-members).
2. Each person opens their invitation link, or selects **Settings → Collaboration → Paste invitation**, chooses a folder such as `Team`, and selects **Join and connect**. The folder name may differ between people; the contents are the same.
3. Under **Collaboration**, each person can set a display name and pick one of 16 cursor colors. Anyone who doesn't pick one gets a random color, which is then kept.

How it behaves:

- Personal sync skips the shared folder. Turning collaboration on or off, or changing the folder, never deletes files on this device or on the server.
- Notes already in the folder are added to the shared vault on the first sync. Moving a note out of the folder removes it from the shared vault and keeps it in your personal vault; moving a note in shares it.
- Offline edits, renames, deletes and conflict copies work as in personal sync. A conflict copy is named after the member who made it, for example `plan.conflict-anna-….md`.
- Revoking one member (`fos vault revoke --vault-id team --member anna`) does not affect anyone else.

### Edit the same note at the same time

When several members have the same Markdown note open, their typing merges as they type, like in an online document editor. Each editor shows the other members' cursors and selections in their colors, with the display name always shown above each cursor, and the status bar lists who else has the note open. Nobody gets a conflict copy for typing at the same time.

- Undo reverts only your own typing.
- Renaming or moving an open note within the folder keeps live editing and cursors.
- In tables shown in Live Preview, the cell another member is typing in is outlined in their color with their name.
- A member who closes the note or goes offline disappears from the others within 30 seconds. Cursors and presence are sent live and never stored.
- If you keep typing offline, your changes are kept on this device and merge when you reconnect. If someone else changed the same words in the meantime, the note switches to the version from the server, and your offline version is saved on this device in the `Flash Sync Conflict Reviews` folder with your additions ==highlighted== and removals ~~struck through~~. A notice links to it.
- When typing pauses, the merged text is saved as an ordinary Markdown file in the shared vault. Members who don't have the note open, older plugin versions and backups get that file as usual.
- An edit made while the note was closed (for example in another app) merges into the live note instead of replacing it.
- Live editing starts once the note has synced at least once. A brand-new note, or one with edits still waiting to upload, uses ordinary file sync until it catches up.
- Attachments and notes over the inline limit (512 KiB) sync as files only.

## Check connection

After entering the server values, select **Save and reconnect**. A successful initial reconciliation shows **Synchronized** in the **Sync** summary; ongoing work may briefly show **Syncing**. If it reports that it can't sign in, verify the vault ID and per-vault credentials, then use **Update password** or paste a new transfer code. If it shows **Disconnected**, verify the `wss://` URL, DNS, TLS certificate, and server availability. Under **Advanced → Diagnostics**, enable **Debug logging** to inspect connection and reconciliation events in Obsidian's developer console, or use **Copy report** for a redacted status report.

For a safe first sync, back up the vault before connecting another device. Conflicting local content is retained as a separate conflict copy for review.

## Server bootstrap CLI

On the target server, install Node.js 22 and npm, clone this repository, then build and install the CLI:

```bash
npm ci
npm run build:server-cli
sudo npm install -g ./packages/server-cli
```

Install the server CLI from repository source by following [the `fos` installation guide](docs/fos-install.md), then use [the `fos` usage guide](docs/fos-usage.md) for bootstrap, vault management, and safe credential handling. `fos` runs on supported Debian/Ubuntu amd64 servers in native, Docker Compose, or Podman Compose mode. The [NATS setup guide](docs/nats-setup.md) covers the managed topology and manual configuration reference.

## Features

Realised:

- [x] MVP: obsidian plugin, sync through NATS server.
- [x] CLI interface for server bootstrap and managment.

Planned:

- [x] Generate an Obsidian import link for vault credentials from the `fos` bootstrap CLI.
- [ ] Add end-to-end encryption for synchronized data.
- [ ] Back up vault content to a remote Git repository.
- [ ] Monitor the NATS server and show usage statistics.
- [ ] `fos` command without unnecessary sudo commands.
