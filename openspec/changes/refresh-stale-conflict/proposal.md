> Approved: 2026-12-04 by the owner (Tony) on the thread decision card "Утвердить план refresh-stale-conflict и разрешить его реализацию?".

## Why

A conflict records the server revision seen at detection. In a shared folder the note keeps changing through live editing, so the revision soon differs and every action ("Keep server version", "Keep my version", "Mark resolved") fails with "Remote changed; refresh conflict review". The settings offer no way to refresh, so such conflicts cannot be closed and the file's outbox stays blocked behind them.

## What Changes

- Every open conflict has a **Refresh** button beside "Mark resolved".
- Refresh re-reads the current server record and rebinds the conflict to it, then shows the live comparison. Nothing is written to notes or the server.
- The existing actions keep their staleness checks and work on the refreshed conflict. "Mark resolved" with disk text that differs from the server uploads that text under CAS against the refreshed revision, and says so in its dialog.
- A missing conflict copy no longer hides Refresh or "Mark resolved"; only "Keep my version" needs the copy.

Non-goals: automatic refresh, changing detection, bulk resolution, a `fos` command (conflicts exist only in the client's local store).

## Impact

- Plugin: `markdown-sync.ts` (`refreshConflict`), `shared-folder.ts`, `main.ts`, `settings/sync-section.ts`, `settings/model.ts`.
- Specs: `conflict-resolution` (ADDED requirement).
