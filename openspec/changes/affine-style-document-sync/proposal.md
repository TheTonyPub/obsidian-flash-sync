> Approved: 2026-12-04 by the owner (Tony) on the thread decision card "Поставить Approved в proposal #38 и начать реализацию?" (stages 1-3 in order, stop after each stage for owner checks).

## Why

In the shared folder, a note is edited as a whole file unless an editor holds its Yjs doc, so concurrent edits meet at a KV revision and become conflict copies, "Remote changed" errors and notes stuck in the upload queue. AFFiNE avoids this: its document is always a CRDT, files on disk are a projection checked against a stored checkpoint, and sync exchanges state-vector diffs. The owner asked to follow that model.

## What Changes

- Stage 1: per-note queue state. A stuck note shows its own error and no longer blocks other notes or inflates the pending counter. A file is never overwritten while it differs from its checkpoint.
- Stage 2: a checkpoint (Yjs state plus the Markdown it was exported to) per shared-folder note. A file edit is merged into the doc three-way against it, with no editor open and no live remote head required.
- Stage 3: Yjs is the source of truth for text `.md` of the shared folder. File edits become doc updates; `f.<fileId>` is materialized from the doc for old clients and readers. A conflict copy appears only when a file cannot be merged.
- Stage 4 (optional): push only what the server lacks (state vector) and compact on a stored cursor.

Each stage ships alone. Stage 1 and 2 are valuable without 3.

Non-goals: personal vault, blobs, a server-side merger or API, client clocks, rewriting existing conflicts (see `refresh-stale-conflict`).

## Impact

- Plugin: `markdown-sync.ts`, `local-store.ts` (new `checkpoints` store, version bump), `live/live-collaboration.ts`, `live/live-doc.ts`, `live/live-transport.ts`, `shared-folder.ts`, `settings/*`.
- Specs: `live-collaborative-editing`, `local-durable-state` (ADDED).
- Related: PR #37 `refresh-stale-conflict` is complementary, not replaced.
