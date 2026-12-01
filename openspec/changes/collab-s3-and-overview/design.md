## Context

`SharedFolderSession` (`shared-folder.ts`) builds a `MarkdownSyncEngine` without `blob`, so blob-dependent shared files stay pending. Presence (`live/awareness.ts`) exists per open note only. Tabs come from `SETTINGS_SECTIONS` in `settings/model.ts`; credentials of fos member users already allow `fos.live.<vaultId>.>`.

## Decisions

1. **One required team S3 as separate settings inside `CollaborationSettings`**, secret in SecretStorage like the password, passed to the session as `blob`. Rejected: reusing personal S3 credentials, which would hand the owner's storage to every member.
2. **Blob key stays `vaults/<vaultId>/blobs/...` with the shared vault ID**, so one team bucket can hold several shared vaults. Rejected: a per-folder prefix, which is unnecessary.
3. **Roster is a new `live/roster.ts`**: 10 s heartbeat, 30 s TTL, leave message on stop, nothing stored. Rejected: deriving members from per-note awareness, which only knows people in the open note; rejected KV entries, which would need cleanup after crashes.
4. **Sidebar is an `ItemView`** (`collaborators-view.ts`) rendered from a small source interface, so it is testable without Obsidian. The status-bar presence item stays as a shortcut. Rejected: a modal, which blocks editing.
5. **Tab rename keeps internal section ids** (`sync` = Overview, `server` = Sync) so saved state, tests and deep links stay valid; only labels, copy and aria text change.

## Risks

- Heartbeats add traffic → one tiny message per client every 10 s on a core subject.
- Same member on two devices appears twice → shown by device, matching cursors.
- Wrong shared S3 values → status shows an attachment error and files stay pending.

## Migration

New settings default to empty. A shared folder enabled before this change must add the S3 before it connects again; nothing is deleted. `fos` invitations carry no S3 yet, so members type it or paste an invitation that has it.
