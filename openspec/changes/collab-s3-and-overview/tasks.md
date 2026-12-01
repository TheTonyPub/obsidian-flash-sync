## Execution notes

- Read `proposal.md`, `design.md`, both spec deltas, `shared-folder.ts`, `main.ts` (`restartShared`, `applyCollaboration`), `settings/{model,tab,sync-section,collaboration-section}.ts`. Base `dev`; plugin-only, local-only; no secrets in fixtures. One owner; RED before behavior code.

## 1. Shared S3
- [x] 1.1 Add S3 fields, validation and `sharedS3Configured` in `collaboration.ts`; secret via SecretStorage in `main.ts`; pass `blob` to `SharedFolderSession`. Done when: `tests/unit/collaboration-session.test.ts` covers validation and upload with and without S3.
- [x] 1.2 Add the File storage group to `settings/collaboration-section.ts`. Done when: fields and the saved-secret hint render and save.

## 2. Collaborators
- [x] 2.1 Add `live/roster.ts` and session `members()`, `setActiveNote()`. Done when: `tests/unit/live-roster.test.ts` covers join, leave, expiry, order, notes.
- [x] 2.2 Add `collaborators-view.ts`, command, status-bar click, styles. Done when: `tests/unit/collaborators-view.test.ts` passes.

## 3. Tabs
- [x] 3.1 Rename tabs and add the Collaboration card to Overview in `settings/sync-section.ts`. Done when: `tests/unit/settings-ui.test.ts` covers labels and both summaries.
- [x] 3.2 Record pending captures in `docs/design/settings-ui/design-qa.md`. Done when: the note lists Overview, Collaboration S3 and Collaborators captures.

## 4. Owner checks (deferrable)
- [ ] 4.1 With a disposable server, two members and a team S3: confirm uploads, the sidebar list, and the renamed tabs.

## 5. Validation
- [ ] 5.1 Run `openspec validate collab-s3-and-overview --strict` (CLI not available in the cloud session; typecheck, lint, unit, simulation and build passed locally).
