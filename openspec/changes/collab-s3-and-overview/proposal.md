> Approved: 2026-11-30 by the owner.

## Why

The shared folder has no S3 today: its engine gets no blob port, so non-Markdown files and Markdown above the inline limit stay local there. A team needs one S3 for everyone, apart from the personal vault, or files would never reach other members. Collaborators are visible only in a status-bar item, and the settings tabs mix connection status with sync details.

## What Changes

- Add one team S3 to Collaboration settings (endpoint, bucket, region, access key, secret in SecretStorage), required to enable the shared folder. Every member uses the same values; a member invitation that carries S3 fills them in. Shared-folder blobs use it with content addressing and SHA-256 checks. It never reuses the personal S3 credentials.
- Add a right-sidebar view "Collaborators" listing every member in the shared folder, including the current user (name, color, current note, online state). The status-bar presence item stays as a compact summary and opens the view.
- Rename tabs: Sync becomes Overview (separate Sync and Collaboration status cards, import-link and manual-setup buttons, conflicts); Server becomes Sync; Collaboration and Advanced stay.

Non-goals: per-file-type storage rules, small non-Markdown files in KV, a storage section in Advanced, server-side filtering, `fos` changes (its invitations carry no S3 yet), syncing settings between devices.

## Impact

- Code: `shared-folder.ts` (blob port), `collaboration.ts`, `main.ts` (view, presence), new `collaborators-view.ts`, `settings/{model,tab,sync-section,server-section,collaboration-section}.ts`, `live/awareness.ts` (roster).
- Tests: new `tests/unit/collaborators-view.test.ts`; shared-folder and settings tests updated.
- Specs: modified `settings-ui` and collaboration specs. Design: `design-qa.md`, captures pending.
