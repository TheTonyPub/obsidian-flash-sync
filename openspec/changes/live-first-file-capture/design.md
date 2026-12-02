## Context

`captureOne` queues an outbox `modify` for any changed in-scope file unless `live.owns(path)` is true, which only holds while an editor has the note open (`LiveCollaboration.sessions`). On startup, reconcile runs before `LiveEditors` binds, so disk edits written by Obsidian's autosave of the last live session are published as whole-file edits with a stale `baseRevision`. `LiveDoc.mergeExternal` already merges a file change into Yjs through a fork of the last base, claimed under `y.<fileId>.u.r<revision>`.

## Decisions

1. **New hook `live.adopt(path, text, previous)` on `LiveFileHook`**, called by `captureOne` for `.md` files of the shared folder before queueing. It opens the note headless (no editor), applies the disk text through a new `LiveDoc.mergeLocalText(text, previous)` and releases. It returns true when the edit is in the live outbox; the file index then records the disk hash as synced. Rejected: keeping `modify` and fixing conflicts afterwards, which still races live materialization.
2. **Live-capable test**: the index entry is synced, and either a session exists or the remote head has `origin.live`. Rejected: adopting every shared note, which would start a Yjs doc for notes nobody edits live.
3. **Local text merge** reuses `applyTextChange` against the doc's `base` fork, not the current text, so concurrent typing stays. No claim key is used: the update is ordinary local typing, so it goes to the live outbox and publishes like any keystroke.
4. **Recovery**: an unresolved merge conflict no longer blocks adoption. The conflict copy stays as the preserved version; the original path continues live.

## Risks

- [Disk text older than the doc is merged as deletions] → diff against the doc's `base`; when `base` text differs from the index base, skip adoption and fall back to `modify`.
- [Headless open when offline] → adoption needs the cached doc; without it fall back to `modify`.

## Migration

None. Existing outbox `modify` operations still publish; new captures use the live path.
