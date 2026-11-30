## Why

Today only size and the `.md` extension decide storage: Markdown up to the inline limit stays in KV, everything else goes to S3, and without S3 it stays local and pending. Users cannot say "sync documents and images, never videos" or cap sizes per kind of file. The settings tabs also mix connection status with sync details, and the new Collaboration state has no overview.

## What Changes

- Add per-device storage rules by file category (Documents, Spreadsheets, Presentations, Images, Audio, Video, Archives, Code/text, Other) plus custom extension overrides. Each rule picks Sync to S3 (default) or Do not sync, with an optional maximum size.
- Rules apply to local capture, startup scans and remote apply. A file excluded by rule is held locally untouched, with no tombstone and no remote change. Pending outbox content is held, never dropped.
- Markdown behavior is unchanged: inline up to the limit, S3 above it, rules never move Markdown into S3 below the limit.
- Rename the tabs: Sync (status) becomes Overview, with separate Sync and Collaboration status cards, import-link and manual-setup buttons and conflicts; Server becomes Sync; Collaboration stays; Advanced stays and gains Storage rules next to the inline limit.

Non-goals: server-side filtering, syncing rules between devices, changing the shared-folder protocol, `fos` changes, new inline storage for binary files.

## Impact

- Code: `packages/plugin/src/blob-storage.ts` (`chooseStorage`), new `storage-rules.ts`, `markdown-sync.ts`, `main.ts`, `settings/{model,tab,sync-section,server-section,advanced-section,collaboration-section}.ts`.
- Tests: new `tests/unit/storage-rules.test.ts`; settings and engine tests updated.
- Specs: new `storage-rules`; modified `settings-ui`. Design: `design-qa.md`, captures pending.
