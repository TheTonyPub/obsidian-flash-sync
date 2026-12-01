> Approved: 2026-11-30 by the owner (Tony) on the thread decision card "Утвердить proposal collaborative-spaces и разрешить коммиты с PR в dev?", covering both collaboration changes.

## Why

A team of up to 20 trusted people wants to work together in Obsidian on a self-hosted server, because self-hosted AFFiNE dropped its collaboration features. Today one vault has exactly one NATS user and one password shared by every device, and nothing in a record names a person. This change adds per-person members and a shared folder; live co-editing follows in `live-collaborative-editing`.

## What Changes

- `fos vault add|rotate|revoke|import|verify --member NAME`: each member is a separate NATS user `fos-vault-<vaultId>@<member>` scoped to the same bucket, with its own password, handoff, rotation and revocation. The existing `fos-vault-<vaultId>` user is unchanged.
- Vault users gain publish/subscribe on `fos.live.<vaultId>.>` for ephemeral collaboration traffic (used by the next change).
- Import payloads may carry `member`; such a payload configures the shared folder instead of the personal vault.
- Plugin: a Collaboration settings group selects one vault folder, server, member login, password (SecretStorage), display name and color. The folder syncs with the shared vault through a second engine with prefix mapping, and personal sync excludes it.
- Records carry optional `origin.member`; status and conflict copies name the member.

Non-goals: per-folder permissions, read-only members, several shared folders per device, E2E encryption, a custom server.

## Impact

- CLI: `packages/server-cli/src/{vault-users,credentials,credential-store,cli,host-deployment,vault-verify,compose-vault-admin}.ts`.
- Plugin: new `packages/plugin/src/shared-folder.ts`; `main.ts`, `config-transfer.ts`, `settings/{model,tab}.ts`, new `settings/collaboration-section.ts`, `markdown-sync.ts` (member in origin).
- Protocol: `packages/protocol/src/index.ts` (`origin.member`).
- Specs: new `collaborative-spaces`; modified `vault-provisioning`.
- Docs: `docs/fos-usage.md`, `README.md`, `docs/design/settings-ui/design-qa.md` (captures pending).
