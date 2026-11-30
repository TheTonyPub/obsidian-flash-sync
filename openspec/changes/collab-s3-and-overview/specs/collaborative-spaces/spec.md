## ADDED Requirements

### Requirement: Shared folder may use its own S3
Collaboration SHALL offer an optional File storage group with endpoint, bucket, region, access key ID and secret access key. The secret SHALL go to SecretStorage and settings SHALL keep only its opaque reference. When complete, the shared folder SHALL store blob content there with content addressing and SHA-256 checks under the shared vault ID; it SHALL NOT use the personal S3 settings. When empty, blob-dependent shared files SHALL stay local and pending and Markdown within the inline limit SHALL still sync. Partial or non-HTTPS values SHALL be refused with a field message.

#### Scenario: Team S3 configured
- **WHEN** a member saves a complete shared S3 and adds `Team/photo.png`
- **THEN** the bytes upload to the shared S3 and a blob record appears in the shared bucket

#### Scenario: No shared S3
- **WHEN** the shared S3 is empty and `Team/photo.png` is added
- **THEN** the file stays local, nothing is published, and notes still sync

### Requirement: Collaborators list in the right sidebar
The plugin SHALL provide a Collaborators view for the right sidebar, opened by a command, the Overview button and the status-bar presence item. It SHALL list every member connected to the shared vault, including the current user first, each with name, cursor color and the shared note they have open, and SHALL say when collaboration is off. Membership SHALL come from heartbeats on a core NATS subject under `fos.live.<vaultId>.`, SHALL NOT be stored, and a member silent for 30 seconds SHALL disappear.

#### Scenario: Members joining and leaving
- **WHEN** a second member connects and later closes Obsidian
- **THEN** the list shows both until the second member leaves or goes silent for 30 seconds

#### Scenario: Offline
- **WHEN** the shared session is offline
- **THEN** the list shows only the current user and the connection state
