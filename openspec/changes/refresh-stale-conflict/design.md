## Context

`validatedAction` and `markResolved` in `markdown-sync.ts` reject when `head.revision !== record.remoteRevision` unless the remote snapshot is identical; tests in `conflict-lifecycle-contract.test.ts` pin that guard. Shared-folder conflicts are listed and routed through `SharedFolderSession` since PR #36. Live edits advance the `f.` revision continuously, so records go stale within minutes.

## Decisions

1. **`MarkdownSyncEngine.refreshConflict(operationId)`** reads `f.<originalFileId>`, then updates the record: `remoteRevision`, `detectionRemoteHash`, `detectionRemoteDeleted`, `remotePath`, `kind`, and `detectionCopyHash` from the current copy (cleared when the copy is gone). It appends history `event: "refreshed"`. It never writes notes, the outbox or KV. Rejected: relaxing the staleness guard in every action, which could overwrite a newer remote version without the user seeing it.
2. **Refresh is explicit** and always listed beside "Mark resolved" (staleness needs a server read per conflict, so it is not precomputed); the user then compares current data. Rejected: refreshing silently on open, which would hide that the server changed.
3. **Disk text that differs from the server**: after refresh, "Mark resolved" queues the existing `manual-edit` modify with `baseRevision` set to the refreshed head, so CAS still orders it. Its dialog names the effect. A deleted remote stays handled by the existing delete path.
4. **Host wiring** adds `refreshConflict` beside the other actions and routes by owner like them.

## Risks

- [User uploads disk text over newer server text] → the dialog says so, and "Compare side by side" shows both first.
- [Copy hash cleared hides a changed copy] → "Keep my version" still requires the copy and its hash.

## Migration

None. Stored records stay valid; refresh only rewrites detection fields.
