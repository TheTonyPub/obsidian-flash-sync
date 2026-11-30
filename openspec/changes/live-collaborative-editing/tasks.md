## Execution notes

- Requires `collaborative-spaces` applied. Read this change, then `packages/plugin/src/{shared-folder,markdown-sync,local-store,main}.ts`.
- Base branch `origin/dev`. Local-only; fixtures contain no secrets.
- One owner carries tests, code and docs. Record RED before behavior code and GREEN afterward.
- Evidence: `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run test:simulation`, `npm run build:plugin`.

## 1. Dependencies

- [ ] 1.1 Add `yjs`, `y-protocols`, `y-codemirror.next`; mark `@codemirror/state` external in `build:plugin`. Done when: the plugin builds and the bundle does not include CodeMirror.

## 2. Core

- [ ] 2.1 `live/text-diff.ts`: apply a text change to `Y.Text` as minimal inserts and deletes. Done when: unit tests cover insert, delete, replace and Unicode.
- [ ] 2.2 `live/live-transport.ts`: batched puts to `y.<fileId>.u.*`, filtered watch, snapshot CAS, compaction. Done when: tests over an in-memory KV cover ordering, duplicates, compaction races and thresholds.
- [ ] 2.3 `local-store.ts`: `liveOutbox` and cached doc state. Done when: restart tests replay pending updates.
- [ ] 2.4 `live/live-doc.ts`: doc lifecycle, materialization to `f.<fileId>` and disk with guards, merge of external file changes. Depends on 2.1 to 2.3. Done when: tests cover closed-note convergence and no feedback loop.

## 3. Editor and presence

- [ ] 3.1 `live/awareness.ts`: core NATS awareness with throttle, refresh and expiry. Done when: tests cover join, leave and expiry.
- [ ] 3.2 `live/editor-binding.ts` and `main.ts`: compartment binding, initial content handoff, local-only undo, presence list. Done when: tests with a headless CodeMirror view cover bind, switch and unbind.

## 4. Simulation and docs

- [ ] 4.1 `tests/simulation/live-editing.test.ts`: 20 clients typing, offline merge, rename and delete of an open note. Done when: all converge.
- [ ] 4.2 README Collaboration section and design note for presence UI (captures pending). Done when: sections exist.
- [ ] 4.3 Run the evidence commands and `openspec validate live-collaborative-editing --strict`. Done when: all pass.

## 5. Owner acceptance (deferrable)

- [ ] 5.1 Two desktops and one phone type in one note on a disposable server; check cursors, offline merge and a closed-note client. Done when: results are recorded in the PR.
