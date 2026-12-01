## ADDED Requirements

### Requirement: One shared folder per device
The plugin SHALL let the user choose one vault folder for collaboration, with a WSS server, a vault ID, a member login, a password stored only in SecretStorage, a display name and a cursor color. When enabled and configured, the folder's contents SHALL sync with that shared vault, where the folder path is removed from remote paths. Personal sync SHALL treat the folder and everything beneath it as out of scope.

#### Scenario: Shared note
- **WHEN** the shared folder is `Team` and Anna creates `Team/plan.md`
- **THEN** the shared vault receives `plan.md`, Boris's device writes it to his own shared folder, and Anna's personal vault does not receive it

#### Scenario: Different folder names
- **WHEN** Boris's shared folder is `Work/Shared`
- **THEN** Anna's `Team/plan.md` appears at `Work/Shared/plan.md`

### Requirement: Shared folder keeps sync guarantees
The shared session SHALL use the durable outbox, CAS, path ownership, tombstones, conflict copies and reconciliation of personal sync, with its own local store. It SHALL reconnect and reconcile independently of personal sync, and offline edits SHALL be published after reconnect.

#### Scenario: Offline edit
- **WHEN** Anna edits `Team/plan.md` offline and reconnects
- **THEN** the edit is published from the outbox, or a conflict copy preserves it if Boris changed the note meanwhile

#### Scenario: Rename across the boundary
- **WHEN** Anna moves `Team/plan.md` to `Private/plan.md`
- **THEN** the shared vault records a delete, and personal sync captures `Private/plan.md` as a new file

### Requirement: Choosing or changing the folder never deletes
Enabling, disabling or changing the shared folder SHALL NOT delete, move or tombstone local or remote files. Disabling SHALL stop the shared session and return the folder to personal scope rules.

#### Scenario: Disable collaboration
- **WHEN** Anna turns collaboration off
- **THEN** `Team/` stays on disk, the shared vault keeps its records, and personal sync applies its normal scope to `Team/`

### Requirement: Member attribution
Records published by the shared session SHALL carry `origin.member`. Conflict copy names SHALL use the member when present. Sync status SHALL show the shared session's state separately.

#### Scenario: Conflict copy name
- **WHEN** Boris's edit loses a CAS race
- **THEN** his preserved copy is named with `boris`, not his device ID

### Requirement: Member import
An import payload with `member` SHALL configure the shared folder after the user chooses a folder, and SHALL NOT change personal sync settings or the personal vault binding.

#### Scenario: Import member link
- **WHEN** Boris opens a member import link
- **THEN** the plugin asks for a folder, stores the password in SecretStorage, and connects the shared session
