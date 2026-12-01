## RENAMED Requirements

- FROM: `### Requirement: Settings use three sections`
- TO: `### Requirement: Settings use four sections`
- FROM: `### Requirement: Sync summarizes state and next action`
- TO: `### Requirement: Overview summarizes state and next action`
- FROM: `### Requirement: Server edits one staged draft`
- TO: `### Requirement: Sync edits one staged draft`

## MODIFIED Requirements

### Requirement: Settings use four sections
Settings SHALL offer exactly Overview, Sync, Collaboration and Advanced, in that order, opening on Overview: keyboard-navigable tabs on desktop, a full-width segmented control on mobile. The Overview tab SHALL show the non-zero count of conflicts needing a decision; the Sync tab SHALL mark a server or attachment-storage error. Overview was Sync and Sync was Server; their content is unchanged apart from this requirement.

#### Scenario: Conflict count on tab
- **WHEN** settings open while two conflicts need a decision
- **THEN** Overview is selected and its tab shows the count 2 next to its label

### Requirement: Overview summarizes state and next action
Overview SHALL show, in order: a Sync status summary, a Collaboration status summary, conflicts, transfer, status-bar mode. The Sync summary SHALL show the aggregate label, one sentence, server, attachment and upload-queue values, and the last reconciliation time when known. While configured it SHALL offer Sync now. On an authentication error it SHALL offer Update password (opens Sync) and Paste transfer code. When unconfigured it SHALL offer Paste transfer code first and Set up manually second. The Collaboration summary SHALL show its own connection state, folder, people connected and waiting uploads, and offer Show collaborators; when off it SHALL offer Paste invitation and Set up collaboration.

#### Scenario: Sign-in failure
- **WHEN** NATS rejects the vault credentials
- **THEN** the Sync summary names the failure, says local edits stay queued, and offers both recovery actions

#### Scenario: Separate statuses
- **WHEN** personal sync is connected and the shared folder is offline
- **THEN** the Sync summary is green and the Collaboration summary says Offline, independently

### Requirement: Sync edits one staged draft
Sync SHALL edit connection and attachment fields as one staged draft. A bound vault ID SHALL be read-only; saved secrets SHALL show a saved state with Replace. Only while the draft differs from saved settings, a persistent bar SHALL show the changed-field count with Discard and Save and reconnect. Leaving with changes SHALL keep the apply, discard or keep choice.

#### Scenario: Unsaved change bar
- **WHEN** the user edits only the server address
- **THEN** that field is marked edited and the bar shows 1 unsaved change until saved or discarded
