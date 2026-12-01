## Context

`cli.ts` builds every handoff with empty S3 fields. Credentials live in `credential-store.ts` as base64url JSON files under `vaults/`, written atomically as root with mode 0600. `protectedSecret` already reads secrets from root-owned 0600 files or a hidden prompt.

## Decisions

1. **New record `vaults/<vaultId>.s3.json`** beside the vault records, validated like them. It cannot collide with `<vaultId>@<member>.json` because vault IDs have no dots. Rejected: embedding S3 in each member record, which duplicates the secret and drifts on change.
2. **`fos vault storage set|show|clear`** is a separate branch of `runVaultCommand`, with no administrator login, since it only edits a local protected file. Rejected: reusing `vault add` flags, which would repeat S3 options on every member.
3. **Refuse before side effects.** `add` and `rotate` look up the S3 before creating or rotating the user, so a refusal never leaves a login nobody received. Rejected: checking after rendering, which would strand the new credential.
4. **`--without-storage` is the only opt-out**, for operators who accept manual entry. Rejected: silently producing an invitation without S3, which the plugin cannot enable.

## Risks

- Secret in the handoff grows it → the existing 4096-character check fails with a clear message.
- Retained S3 survives vault revocation → `storage clear` is documented; it holds no vault login.

## Migration

None. Vaults without a stored S3 keep working; only new member handoffs need it.
