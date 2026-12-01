## Execution notes

- Read `proposal.md`, `design.md`, both spec deltas, `credential-store.ts`, and `runVaultCommand`, `runImportCommand`, `protectedSecret` in `cli.ts`. Base `dev`; local-only, no real host actions, no secrets in fixtures. One owner; RED before behavior code.

## 1. Storage record
- [x] 1.1 Add `StorageRecord` and `readStorage|writeStorage|removeStorage` in `credential-store.ts`. Done when: `tests/unit/server-cli-storage.test.ts` stores, reads and clears `vaults/<id>.s3.json`.

## 2. Commands
- [x] 2.1 Add `fos vault storage set|show|clear` with protected secret input and redacted output. Done when: tests cover set, show without secret, bad endpoint, missing field, unprotected file and a secret passed as an argument.
- [x] 2.2 Put stored S3 into member handoffs for add, rotate and import; refuse before side effects; add `--without-storage`. Done when: tests cover the payload, S3_STORAGE_REQUIRED with no write, and the opt-out.

## 3. Docs
- [x] 3.1 Document the commands in `docs/fos-usage.md` and the help text. Done when: the section links the member flow.

## 4. Owner checks (deferrable)
- [ ] 4.1 On a disposable host: set a team S3, add a member, scan the invitation in Obsidian and confirm Collaboration is filled.

## 5. Validation
- [ ] 5.1 Run `openspec validate fos-team-s3 --strict` (CLI unavailable in the cloud session; typecheck, lint, unit and bundle tests run locally).
