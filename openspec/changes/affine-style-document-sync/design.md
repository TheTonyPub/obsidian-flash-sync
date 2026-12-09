## Context

AFFiNE (`nbstore`, `disk_sync`): every local edit is written to a durable update log first; sync is `diffUpdate(doc, remoteStateVector)` both ways, idempotent; errors are tracked per doc; a file has a checkpoint `{snapshot, markdown}`, a file edit is a three-way merge into Yjs, and an unverifiable merge or a dirty file leaves the file untouched and writes a candidate beside it.

Here, `publishOne` CAS-publishes whole `f.` records and `resolveMarkdown` (diff3 by lines) decides merge or conflict. `LiveDoc` already keeps `base` and `synced` (`LiveDocRecord`) and `LiveCollaboration.adopt` merges disk text into a doc, but only for live-capable notes (remote head from Yjs or a doc exists). The `y.<fileId>.s` and `.u.*` keys already form a durable update log. Conflicts bind to `remoteRevision`, so they go stale (PR #37).

## Decisions

1. **Stages are independent releases**, each behind the existing shared-folder setting and ordered by risk. Rejected: one switch-over release; a failure would block all collaboration.
2. **Checkpoint per note** is the existing `live-docs` record (`state`, `base`, `synced`); no new store. A note with `base` and `synced` is live-capable. Written only after the file and the doc agree. Rejected: keeping `baseContent` in each outbox operation; it is one stale string per edit and loses the Yjs identity needed for a true merge.
3. **File edit = three-way merge into Yjs** from the checkpoint (base), the current doc (ours) and the file (theirs), applied as a doc update and persisted in `live-outbox` before it counts as pending. Rejected: diff3 between file versions on a revision mismatch (current behavior).
4. **Guard, not overwrite**: writing a note from the doc is skipped while the file differs from the checkpoint; the doc text is written as `<name>.candidate-<member>.md` only if the merge fails verification. Reuses `applyGuards`. Rejected: last write wins.
5. **Source of truth by note, not by session**: text `.md` in the shared folder are live-capable from first sync. No old clients exist, so `f.<fileId>` for these notes keeps only metadata (path, tombstone, `fileId`, hash) and the text lives in `y.*`; path ownership, rename and delete stay as they are. Rejected: dropping `f.` records, which carry path and delete ordering.
6. **Per-note queue state**: the outbox error, retry count and next attempt are keyed by `fileId`; `pending` counts notes with work not marked stuck, and settings list stuck notes separately. Rejected: a global backoff.
7. **State-vector push (stage 4)**: store the remote state vector per note and publish `diffUpdate` only; compaction keeps current thresholds. Rejected for stage 1-3: the update log is already idempotent.

## Risks

- [Checkpoint drifts from the file] → verify by re-export before trusting it; on mismatch fall back to the file path and log `checkpoint.mismatch`.
- [Merge reshapes tables or formatting] → reuse `minimalChanges` and the table formatting filter; tests on tables.
- [Doc and `f.` hash disagree] → reconcile prefers the doc and logs the divergence.
- [Larger local state] → checkpoints only for shared-folder `.md`; size capped by the inline limit.

## Migration

No schema change: checkpoints are the existing `live-docs` records, built when a note is opened live or adopted. Stage 3 is enabled by the `documentSync` setting, default off until accepted.

Affected: conflict review, queue counters, reconcile on reconnect, file writes (`applyGuards`), IndexedDB. Unchanged: cursors, blobs/S3, personal vault, server, `fos`. Check: sync-scope exclusions, manual-edit resolution for Yjs-first notes.
