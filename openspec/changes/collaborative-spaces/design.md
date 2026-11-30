## Context

`vault-users.ts` allows one NATS user per vault (`existingFor` rejects any other name) and renders the same subject permissions for it in `renderManagedAuthorization`; `credentials.ts` duplicates that block for bootstrap. `parseManagedAuthorization` in `host-deployment.ts` reads users back by the `fos-vault-` prefix. In the plugin, `main.ts` owns exactly one `MarkdownSyncEngine`, one `KvPort` and one `LocalStore`; the engine talks to Obsidian only through the `MarkdownVault` port, and `sync-scope.ts` already gates paths per device.

## Decisions

1. **A shared folder is an ordinary vault.** The team shares one `OBS_<vaultId>_FILES` bucket, so fileId, CAS, path ownership, tombstones and conflicts work unchanged. Rejected: a new "space" bucket type, which would duplicate provisioning, backup and verification.
2. **Member users.** Username `fos-vault-<vaultId>@<member>`; `member` matches `^[a-z0-9][a-z0-9_-]{0,31}$`. `@` cannot appear in a vault ID, so parsing is unambiguous. Members get the same bucket permissions as the vault user. Rejected: one shared password plus a display name, because it cannot revoke one person.
3. **Collaboration subjects now.** Every vault user also gets `fos.live.<vaultId>.>` publish and subscribe. Core NATS subjects are not captured by the KV stream, so presence never touches stored data. Adding them here avoids a second authorization migration for live editing.
4. **Credential store keys.** Member records live at `vaults/<vaultId>@<member>.json` with `member` set; validation requires the matching username. Existing records are untouched.
5. **Plugin: second engine over a prefixed port.** New `shared-folder.ts` exports `PrefixedVault`, which wraps the Obsidian port, maps local `<folder>/x` to remote `x`, and drops events outside the folder. `SharedFolderSession` owns its own connection, `LocalStore` (`flash-sync-<deviceId>-<vaultId>-shared`), `SyncStatus` and engine, reusing `connectVault` and `MarkdownSyncEngine` unchanged. Rejected: one engine with two buckets, which would rewrite every KV call.
6. **Exclusion.** The personal scope matcher is wrapped so the shared folder and its contents are out of scope; existing scope semantics mean nothing is deleted when the folder is chosen.
7. **Editor capture routing.** The CodeMirror listener sends a path inside the shared folder to the shared session with the prefix stripped; other paths go to the personal engine.
8. **Attribution.** `RecordOrigin.member` is optional, validated with the member pattern, and set by the shared session. Conflict copy names use the member instead of the device ID when present.
9. **Import.** `TransferConfig.member` is optional. With it, the import modal asks for a folder and fills the Collaboration group; without it, behavior is unchanged.

## Risks

- [Two engines double reconnect and status work] → the shared session reuses the plugin's retry policy and shows its own line in Sync.
- [Moving the shared folder] → changing the folder disconnects and rebinds; files are never moved or deleted automatically.
- [A folder that already holds personal files] → the first reconcile treats them as local creates in the shared vault; Settings warns before applying.
- [Old servers lack `fos.live` permissions] → any later `fos vault add/rotate/revoke` re-renders all users; docs say so.

## Migration

No data migration. Existing vault users gain the extra subject the next time the managed block is rendered. Plugins without a shared folder behave as before.
