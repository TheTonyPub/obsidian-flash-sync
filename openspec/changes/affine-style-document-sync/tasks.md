## Execution notes

- Read `proposal.md`, `design.md`, the spec deltas, `markdown-sync.ts` (`publishOne`, `captureOne`, `adoptParkedEdits`), `local-store.ts`, `live/live-collaboration.ts` (`adopt`), `live/live-doc.ts`, `shared-folder.ts`. Base `dev`; local-only, TDD (RED before behavior code), no secrets. One owner. Stages ship separately; stop after each for owner acceptance. `refresh-stale-conflict` is independent and goes first.

## 1. Stage 1: per-note queue
- [x] 1.1 Key outbox error, retry and next attempt by `fileId`; one failing note never delays others. Done when: a unit test with 24 queued notes and one failing shows 24 published.
- [x] 1.2 Split status into waiting and needs-attention counts; list stuck notes in settings with their error. Done when: `settings-ui.test.ts` covers both lines.
- [x] 1.3 Skip writing doc or remote text over a file that differs from its last known hash. Done when: a test shows the file kept and the write retried after merge.

## 2. Stage 2: checkpoints
- [ ] 2.1 Add the `checkpoints` store (version bump) with get/put/delete in `local-store.ts`. Done when: migration and persistence tests pass.
- [ ] 2.2 Write checkpoints when file and doc agree (open, adopt, materialize); build lazily from `LiveDocRecord.base`. Done when: tests cover each writer and a mismatch fallback.
- [ ] 2.3 Merge a file edit into the doc three-way from the checkpoint with no open editor and no live head; persist in `live-outbox` first. Done when: a simulation test shows two clients, one closed note, no conflict copy.
- [ ] 2.4 Write a candidate note beside the file when the merge is unverifiable. Done when: a test asserts file unchanged, candidate present, no data lost.

## 3. Stage 3: Yjs-first (setting, default off)
- [ ] 3.1 Route text `.md` capture of the shared folder to doc updates; stop publishing whole-file `modify` for them. Done when: simulation shows no `modify` and no conflict copy on concurrent line edits.
- [ ] 3.2 Keep `f.<fileId>` as metadata only (path, tombstone, hash), updated by CAS; reconcile prefers the doc and logs divergence. Done when: tests cover path, rename, delete and CAS retry.
- [ ] 3.3 Cover offline accumulation, replay idempotency, rename and delete with pending updates. Done when: simulation tests pass.

## 4. Stage 4 (optional)
- [ ] 4.1 Store the remote state vector per note and publish `diffUpdate` only. Done when: a test shows reconnect pushes only missing updates.

## 5. Owner checks (deferrable)
- [ ] 5.1 Two members on the test vault: same-line edit with one offline; table edit; 24-note queue drains.

## 6. Validation
- [ ] 6.1 Run `openspec validate affine-style-document-sync --strict`, typecheck, lint, unit and simulation tests.
