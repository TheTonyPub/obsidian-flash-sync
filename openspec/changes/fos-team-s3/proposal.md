> Approved: 2026-12-01 by the owner.

## Why

The plugin now requires one team S3 for the shared folder, but `fos` cannot carry it: every handoff is built with empty S3 fields, so each member must type the endpoint, bucket and keys by hand. The operator who creates the shared vault should set the S3 once and hand out a single import link.

## What Changes

- Add `fos vault storage set|show|clear --vault-id ID` for the shared vault's S3: endpoint (HTTPS), bucket, region, access key ID, and the secret read from a protected input file or hidden prompt, never from an argument. `show` redacts the secret.
- Store it in a new protected record next to the vault credentials (root-owned, mode 0600), with the existing ownership checks and rollback rules; `storage clear` removes it.
- Include the stored S3 in the handoff of `fos vault add|rotate --member` and `fos import --member`, so the plugin fills Collaboration without manual entry.
- BREAKING: a member handoff is refused, before any credential changes, without stored S3 unless `--without-storage` is given, because the plugin cannot enable collaboration without it.
- Keep the 4096-character handoff limit; fail with a clear message if the S3 values push it over.

Non-goals: creating buckets or S3 accounts, testing S3 access from `fos`, personal (non-member) vault handoffs, any plugin change, remote hosts.

## Impact

- Code: `packages/server-cli/src/{cli,credential-store,handoff-builder,vault-admin}.ts`, docs `docs/fos-usage.md`.
- Tests: new `tests/unit/server-cli-storage.test.ts`; handoff and import tests updated.
- Specs: modified `vault-provisioning` and `credential-import-handoff`; new `team-storage`.
