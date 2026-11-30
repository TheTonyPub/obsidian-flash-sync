## ADDED Requirements

### Requirement: Vault members
The CLI SHALL accept `--member NAME` on `fos vault add`, `rotate`, `revoke`, `verify` and `fos import`, where NAME matches `^[a-z0-9][a-z0-9_-]{0,31}$`. A member SHALL be a separate NATS user `fos-vault-<vaultId>@<member>` with its own random password of at least 128 bits, the same bucket permissions as the vault user, and no administration rights. Adding a member SHALL require an existing bucket or create it exactly as vault add does. Rotation and revocation SHALL affect only that member. `--keep` SHALL retain only that member's credential in a separate protected record. Without `--member`, commands SHALL behave as before.

#### Scenario: Add two members
- **WHEN** an administrator adds members `anna` and `boris` to vault `team`
- **THEN** both connect to `OBS_team_FILES` with different passwords, and each receives its own import URI carrying the member name

#### Scenario: Revoke one member
- **WHEN** the administrator revokes `anna`
- **THEN** `anna` can no longer authenticate, her retained record is removed, and `boris` and the vault user keep working

#### Scenario: Invalid member
- **WHEN** NAME is `Anna!` or longer than 32 characters
- **THEN** the CLI refuses before changing authorization

### Requirement: Live collaboration subjects
Every rendered vault and member user SHALL be allowed to publish and subscribe on `fos.live.<vaultId>.>` and on no other vault's live subjects. Those subjects SHALL NOT be part of any JetStream stream.

#### Scenario: Cross-vault live traffic
- **WHEN** a member of vault `team` publishes on `fos.live.other.x`
- **THEN** NATS rejects the publish
