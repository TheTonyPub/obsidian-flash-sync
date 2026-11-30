> Approved: 2026-11-30 by the owner (Tony) on the thread decision card "Утвердить proposal collaborative-spaces и разрешить коммиты с PR в dev?", covering both collaboration changes.

## Why

The team needs several people to type in the same note at once and see each other's cursors, as in Google Docs. Whole-file sync with CAS turns simultaneous typing into conflict copies. This change adds CRDT editing for Markdown notes inside the shared folder from `collaborative-spaces`.

## What Changes

- Each Markdown note in the shared folder gets a Yjs document keyed by `fileId`. Updates are stored in the shared vault's KV bucket under `y.<fileId>.u.<id>`, with a compacted snapshot at `y.<fileId>.s` written by CAS.
- The Obsidian editor binds to the Yjs text through `y-codemirror.next` while a shared note is open, so keystrokes reach other open editors within about 100 ms.
- Cursors, selections, names and colors travel as ephemeral awareness on core NATS `fos.live.<vaultId>.aw.<fileId>`; open notes show who is present.
- The writer of a snapshot also publishes the note's Markdown to `f.<fileId>`, so closed notes, backups and older clients still see plain files.
- Edits that bypass the editor (other plugins, file changes, offline file sync) become Yjs diffs, not overwrites. Offline Yjs updates go to the durable outbox first.
- Live notes resolve concurrent text edits automatically; conflict copies remain for binary files and delete-versus-edit races.

Non-goals: comments, version history UI, per-note permissions, rich-text blocks, live editing outside the shared folder.

## Impact

- Plugin: new `packages/plugin/src/live/{live-doc,live-transport,awareness,editor-binding,text-diff}.ts`; `shared-folder.ts`, `local-store.ts` (live outbox and doc state), `main.ts` (editor extension), `markdown-sync.ts` (suppress captures of live writes).
- Build: `package.json` adds `yjs`, `y-protocols`, `y-codemirror.next`, `@codemirror/state` (external).
- Specs: new `live-collaborative-editing`. Depends on `collaborative-spaces`.
