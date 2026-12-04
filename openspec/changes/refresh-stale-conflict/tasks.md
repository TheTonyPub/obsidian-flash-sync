## Execution notes

- Read `proposal.md`, `design.md`, the spec delta, `markdown-sync.ts` (`validatedAction`, `markResolved`, `compareConflict`), `shared-folder.ts`, `main.ts` (`conflictOwner`), `settings/sync-section.ts` (`renderActions`) and `tests/unit/conflict-lifecycle-contract.test.ts`. Base `dev`; local-only, TDD (RED before behavior code), no secrets. One owner.

## 1. Engine
- [ ] 1.1 Add `refreshConflict` rebinding detection fields and appending history; no note, outbox or KV writes. Done when: new contract tests (moved revision, deleted copy, deleted remote, unknown id) pass and existing staleness tests still pass.
- [ ] 1.2 Cover refresh then `keepRemote`, then `markResolved` with differing disk text (CAS publish, CAS failure makes a new conflict). Done when: tests pass.

## 2. Host and UI
- [ ] 2.1 Add `refreshConflict` to `SharedFolderSession`, `main.ts` owner routing and `settings/model.ts`. Done when: `collaboration-session.test.ts` covers the shared route.
- [ ] 2.2 Show a "Remote changed" notice and Refresh button when the comparison is stale; mark-resolved dialog names the disk-text upload. Done when: `settings-ui.test.ts` covers both.

## 3. Owner checks (deferrable)
- [ ] 3.1 On a stuck vault, refresh and close the old conflicts, then confirm the upload queue empties.

## 4. Validation
- [ ] 4.1 Run `openspec validate refresh-stale-conflict --strict`, typecheck, lint and unit tests.
