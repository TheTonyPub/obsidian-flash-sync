## Execution notes

- Read `proposal.md`, `design.md`, the spec delta, `markdown-sync.ts` (`captureOne`, `LiveFileHook`), `live/live-collaboration.ts`, `live/live-doc.ts` (`mergeExternal`, `open`) and `shared-folder.ts`. Base `dev`; local-only, TDD (RED before behavior code), no secrets. One owner.

## 1. Quiet conflict wait
- [x] 1.1 Park a file edit behind an unresolved conflict for 5 minutes and replay it on resolution. Done when: `conflict-lifecycle-contract.test.ts` "parks a further edit" passes (PR #33).

## 2. Adopt disk text
- [x] 2.1 Add `LiveDoc.mergeLocalText(text, previous)` applying the diff to a fork of `base`; unit tests: kept concurrent typing, base mismatch returns false. Done when: tests in `live-doc.test.ts` pass.
- [x] 2.2 Add `LiveCollaboration.adopt(path, text, previous)` (headless open, live-capable test, release) and `LiveFileHook.adopt`; wire in `shared-folder.ts`. Done when: tests cover live record head, open session, unsynced note and offline fallback.
- [x] 2.3 Call the hook from `captureOne` before queueing; on success update the index hash without an outbox operation. Done when: a simulation test in `tests/simulation/live-editing.test.ts` shows no `modify`, no conflict copy and the text in both clients after a startup capture.

## 2b. Notes stuck behind a conflict
- [x] 2.4 Merge file edits parked behind an unresolved conflict into the note's Yjs doc (newest snapshot against the oldest base) and drop them; real line conflicts stay parked. Done when: `conflict-lifecycle-contract.test.ts` "merges edits parked behind a conflict" passes.

## 3. Logging
- [x] 3.1 Log `live.adopt` (result, reason) in the recent log without note content. Done when: a test asserts the entry and its fields.

## 4. Owner checks (deferrable)
- [ ] 4.1 With two members, edit a table on both while one restarts; confirm no conflict copy and an intact table.

## 5. Validation
- [ ] 5.1 Run `openspec validate live-first-file-capture --strict`, typecheck, lint and unit tests.
