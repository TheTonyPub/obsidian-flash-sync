> Approved: 2026-12-02 by the owner (Tony) on the thread decision card "Утвердить proposal live-first-file-capture и разрешить его реализацию?".

## Why

At startup, before an editor binds to a note's live doc, the file engine captures a note changed on disk and publishes it as a whole-file `modify`. The note's `f.` record has often moved on through live materialization, so the CAS fails, a conflict copy is created, and the unresolved conflict keeps the note out of live editing. The member then edits whole files while others edit live, which can corrupt tables.

## What Changes

- A disk change to a Markdown note of the shared folder becomes a Yjs edit (diff against the doc's last known base) when the note is live-capable, instead of an outbox `modify`. The edit is persisted in the live outbox first.
- Live-capable means the note is synced and its remote head is a live record or a live doc exists for it. Other notes keep the file path.
- A note whose last publish conflicted rejoins live editing once the conflict copy exists, with the disk text merged into Yjs.
- A file edit waiting behind an unresolved conflict is checked every 5 minutes, and resolving the conflict replays it at once (already implemented in PR #33).

Non-goals: live editing outside the shared folder, blobs, changing conflict copies for non-live notes.

## Impact

- Plugin: `markdown-sync.ts` (capture hook), `live/live-collaboration.ts` (adopt disk text), `live/live-doc.ts`, `shared-folder.ts`.
- Specs: `live-collaborative-editing` (ADDED requirement).
