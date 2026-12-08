## Execution notes

- Read `proposal.md`, `design.md`, the spec deltas, `markdown-sync.ts` (`publishOne`, `captureOne`, `adoptParkedEdits`), `local-store.ts`, `live/live-collaboration.ts` (`adopt`), `live/live-doc.ts`, `shared-folder.ts`. Base `dev`; local-only, TDD (RED before behavior code), no secrets. One owner. Stages ship separately; stop after each for owner acceptance. `refresh-stale-conflict` is independent and goes first.

## 1. Stage 1: per-note queue
- [x] 1.1 Key outbox error, retry and next attempt by `fileId`; one failing note never delays others. Done when: a unit test with 24 queued notes and one failing shows 24 published.
- [x] 1.2 Split status into waiting and needs-attention counts; list stuck notes in settings with their error. Done when: `settings-ui.test.ts` covers both lines.
- [x] 1.3 Skip writing doc or remote text over a file that differs from its last known hash. Done when: a test shows the file kept and the write retried after merge.

## 2. Stage 2: checkpoints
- [x] 2.1 Reuse the `live-docs` store (`base` + `synced`) as the checkpoint instead of a new store; no IndexedDB version bump. Done when: `adopt` treats a doc with `base` and `synced` as live-capable (tests in `document-sync.test.ts`).
- [x] 2.2 Checkpoints are written by the existing open, adopt and materialize paths. Done when: the checkpoint test passes and fails when the checkpoint lookup is disabled.
- [x] 2.3 Merge a file edit into the doc three-way with no editor and no live head when a checkpoint exists. Done when: `document-sync.test.ts` "merges into the doc from a stored checkpoint" passes.
- [x] 2.4 An unmergeable edit keeps the file and uses the existing conflict-copy path (no separate candidate file). Done when: existing conflict tests still pass.

## 3. Stage 3: Yjs-first (setting, default off)
- [x] 3.1 Setting `documentSync` (default off, toggle in Collaboration) makes every synced text note live-capable; disk edits merge into the doc instead of a whole-file `modify`. Done when: same-line edits on two closed notes merge with no conflict copy.
- [ ] 3.2 Deferred: `f.<fileId>` still carries the text and is materialized from the doc as today; metadata-only records need a separate change.
- [ ] 3.3 Offline fallback is covered (no merge without a checkpoint and server); rename and delete with pending doc updates are not yet tested.

## 4. Stage 4 (optional)
- [ ] 4.1 Store the remote state vector per note and publish `diffUpdate` only. Done when: a test shows reconnect pushes only missing updates.

## 5. Owner checks (deferrable)
- [ ] 5.1 Two members on the test vault: same-line edit with one offline; table edit; 24-note queue drains.

## 6. Validation
- [ ] 6.1 Run `openspec validate affine-style-document-sync --strict`, typecheck, lint, unit and simulation tests.
