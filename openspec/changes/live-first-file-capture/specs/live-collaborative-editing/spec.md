## ADDED Requirements

### Requirement: Disk edits of live notes join the Yjs doc
A change to a Markdown note of the shared folder that reaches the file engine while no editor holds the note SHALL be merged into the note's Yjs doc as a diff against the doc's last known base, and persisted in the live outbox, when the note is live-capable. It SHALL NOT be published as a whole-file `modify`. A note is live-capable when it is synced and either has an open live doc or its remote record was written from Yjs. Other notes and blobs SHALL keep the file path. When the doc cannot be opened or its base does not match, the change SHALL be queued as an ordinary file edit.

#### Scenario: Startup after a live session
- **WHEN** Obsidian saved a live note to disk, the note was materialized by another member, and the plugin starts
- **THEN** the disk text is merged into the doc, no `modify` is queued and no conflict copy is created

#### Scenario: Concurrent typing is kept
- **WHEN** another member types in the same note while the disk edit is merged
- **THEN** both changes appear in the merged text

#### Scenario: Offline or unmatched base
- **WHEN** the doc cannot be opened offline or its base differs from the file index
- **THEN** the change is queued as a file edit with the existing conflict handling

### Requirement: Edits behind a conflict wait quietly
A file edit that waits for an unresolved conflict of the same file SHALL be retried at most every 5 minutes and SHALL NOT be logged as a publish failure. Resolving the conflict SHALL replay it at once.

#### Scenario: Waiting edit
- **WHEN** a second edit of a conflicted file reaches the outbox
- **THEN** it stays pending with a next attempt about 5 minutes away and no error entry
