## Context

After `collaborative-spaces`, a `SharedFolderSession` syncs a folder through `MarkdownSyncEngine`, which publishes whole files to `f.<fileId>` with CAS and makes conflict copies on races. `main.ts` already registers a CodeMirror `updateListener`; Obsidian ships CodeMirror 6, so `@codemirror/view` and `@codemirror/state` stay external. The engine ignores KV keys that do not start with `f.`, so `y.*` keys can share the bucket.

## Decisions

1. **Yjs, one doc per note.** `Y.Doc` with `Y.Text("md")`, keyed by `fileId` so renames keep history. Rejected: OT (needs a server to order operations) and Automerge (larger bundle, weaker CodeMirror binding).
2. **Durable updates in KV, not a new stream.** Each batch (≤50 ms, merged with `Y.mergeUpdates`) is a put to `y.<fileId>.u.<random>`. A filtered KV watch on `y.<fileId>.>` delivers history and live updates in order. Rejected: a separate JetStream stream, which needs new provisioning and permissions.
3. **Compaction by CAS.** When updates exceed 200 or 256 KiB, a client merges snapshot and updates, writes `y.<fileId>.s` by CAS, then deletes the merged update keys. The snapshot is written before deletes, so any reader sees either an update or a snapshot containing it; Yjs applies duplicates idempotently.
4. **Markdown materialization.** When typing pauses, the open client with the lowest awareness ID (or a client closing the note) writes the Yjs text to `f.<fileId>` by CAS with `origin.live = true` and records the file revision in the doc's `meta` map. While a note is bound, the file engine neither captures nor writes it to disk; it hands remote text to the live doc. A remote `f.<fileId>` without `origin.live` and newer than the recorded revision (an older client, an edit while the note was closed) is turned into a Yjs diff by `text-diff.ts` in a fork of the last materialized base; one client claims it with `create` on `y.<fileId>.u.r<revision>`, so it is merged once, never applied as an overwrite.
5. **Editor binding.** A per-view `Compartment` adds `yCollab(text, awareness, { undoManager })` when the view shows a note in the shared folder and removes it on switch. Before binding, the editor content is replaced by the Yjs text once, as a non-user transaction. Remote edits are kept out of the editor's undo history, so undo covers only local changes.
6. **Awareness on core NATS.** `y-protocols/awareness` state (name, color, cursor) is published on `fos.live.<vaultId>.aw.<fileId>`, throttled to 100 ms, refreshed every 15 s, expired after 30 s. Nothing is stored.
7. **Offline and restart.** Each local update is appended to a `liveOutbox` store in `LocalStore` before publish and removed after the KV put succeeds. The merged doc state is cached per `fileId` so a note opens offline and merges on reconnect. On reconnect, before publishing, the last fully published state, that state plus the queued updates, and the server state are compared with `diff3` (lines, then characters). Overlap reverts the doc to the server text with a local edit published with the queue, and the device's version goes to a local-only note in the conflict review folder.

## Risks

- [Obsidian rewrites the file under the binding] → apply guards and a test that a guarded write does not re-enter Yjs.
- [Unbounded update keys] → compaction thresholds; a test with 1000 updates.
- [Snapshot session downloads `y.*` values] → filter the snapshot to `f.` and `p.` keys.
- [20 cursors flood the subject] → throttle and expiry; awareness carries no document text.
- [Delete while others type] → the delete tombstone wins as today; editors with the note open keep their text as a conflict copy.

## Migration

None. Notes gain Yjs state when first opened in a live session; closed notes keep syncing as files.
