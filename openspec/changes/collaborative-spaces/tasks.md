## Execution notes

- Read `proposal.md`, `design.md`, both spec deltas, then `packages/server-cli/src/{vault-users,credentials,credential-store,cli,host-deployment,vault-verify}.ts`, and `packages/plugin/src/{main,config-transfer,sync-scope}.ts`, `settings/{model,tab}.ts`.
- Base branch `origin/dev`. Local-only: no host, release, tag or real-vault actions. Fixtures contain no real secrets.
- One owner carries tests, code and docs. Record RED before behavior code and GREEN afterward.
- Evidence: `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build:plugin`, `npm run build:server-cli`.

## 1. CLI members

- [ ] 1.1 `vault-users.ts`: `ManagedVaultUser.member?`, member username helper and validation, `addVaultUser/rotateVaultUser/revokeVaultUser/inspectVaultUser` take an optional member; collisions keyed by username. Done when: `tests/unit/server-cli-vault-users.test.ts` covers add, rotate, revoke of two members beside the vault user and invalid names.
- [ ] 1.2 Render `fos.live.<vaultId>.>` for every vault and member user in `vault-users.ts` and `credentials.ts`; parse member users in `host-deployment.ts`. Done when: render/parse round-trip tests pass for both forms.
- [ ] 1.3 `credential-store.ts`, `vault-verify.ts`, `compose-vault-admin.ts`: member records and verification by username. Done when: store and verify tests cover a member.
- [ ] 1.4 `cli.ts`: `--member` on vault add/rotate/revoke/verify and import; handoff carries `member`. Done when: CLI wiring tests cover each action with a member and the usage text lists it.

## 2. Protocol and transfer

- [ ] 2.1 `RecordOrigin.member?` with validation in `packages/protocol/src/index.ts`. Done when: protocol tests accept a valid member and reject an invalid one.
- [ ] 2.2 `TransferConfig.member?` in `config-transfer.ts` and `handoff-builder.ts`. Done when: round-trip tests with and without member pass.

## 3. Plugin shared folder

- [ ] 3.1 `shared-folder.ts`: `PrefixedVault` and folder helpers. Done when: `tests/unit/shared-folder.test.ts` covers mapping, filtering, rename in/out/within and conflict-copy paths.
- [ ] 3.2 Engine sets `origin.member` and uses it in conflict copy names. Depends on 2.1. Done when: engine tests cover both.
- [ ] 3.3 `SharedFolderSession` in `shared-folder.ts` with its own connection, store, status and retry; `main.ts` starts and stops it, excludes the folder from personal scope and routes editor capture. Depends on 3.1. Done when: tests cover start, stop, folder change without deletes, and routing.
- [ ] 3.4 Settings: fields in `settings/model.ts`, new `settings/collaboration-section.ts` registered in `tab.ts`, member import flow in `transfer-modals.ts`, theme variables only. Done when: `tests/unit/settings-ui.test.ts` covers the group and member import.

## 4. Docs

- [ ] 4.1 `docs/fos-usage.md` (members), `README.md` (Collaboration), `docs/design/settings-ui/design-qa.md` (captures pending). Done when: sections exist and link from Settings text.

## 5. Verification

- [ ] 5.1 Run the evidence commands and `openspec validate collaborative-spaces --strict`. Done when: all pass, summarized in the PR.

## 6. Owner acceptance (deferrable)

- [ ] 6.1 On a disposable server, add two members, connect two desktops and one phone to a shared folder, and check create, edit, rename, delete, offline edit and revoke. Done when: results are recorded in the PR.
