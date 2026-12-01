## ADDED Requirements

### Requirement: Shared folder requires a team S3
Collaboration SHALL have a File storage group with endpoint, bucket, region, access key ID and secret access key, and the shared folder SHALL NOT be enabled until all are valid (HTTPS endpoint). All members of a shared vault use the same S3. The secret SHALL go to SecretStorage and settings SHALL keep only its opaque reference. The shared folder SHALL store blob content there with content addressing and SHA-256 checks under the shared vault ID and SHALL NOT use the personal S3 settings. A member invitation that carries S3 SHALL fill these fields; one without S3 SHALL save the login with collaboration off and say that the S3 must be entered.

#### Scenario: Team S3 configured
- **WHEN** a member saves a complete S3 and adds `Team/photo.png`
- **THEN** the bytes upload to the team S3 and a blob record appears in the shared bucket

#### Scenario: Enabling without S3
- **WHEN** the member turns collaboration on with the S3 fields empty
- **THEN** each missing field shows a message and collaboration stays off

#### Scenario: Invitation without S3
- **WHEN** the member joins from an invitation with no S3
- **THEN** the login is saved, collaboration stays off, and the member is told to enter the team S3

### Requirement: Collaborators list in the right sidebar
The plugin SHALL provide a Collaborators view for the right sidebar, opened by a command, the Overview button and the status-bar presence item. It SHALL list every member connected to the shared vault, including the current user first, each with name, cursor color and the shared note they have open, and SHALL say when collaboration is off. Membership SHALL come from heartbeats on a core NATS subject under `fos.live.<vaultId>.`, SHALL NOT be stored, and a member silent for 30 seconds SHALL disappear.

#### Scenario: Members joining and leaving
- **WHEN** a second member connects and later closes Obsidian
- **THEN** the list shows both until the second member leaves or goes silent for 30 seconds

#### Scenario: Offline
- **WHEN** the shared session is offline
- **THEN** the list shows only the current user and the connection state
