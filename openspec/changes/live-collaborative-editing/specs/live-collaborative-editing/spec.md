## ADDED Requirements

### Requirement: Simultaneous typing merges
When two or more members edit the same Markdown note in the shared folder at the same time, the plugin SHALL merge their edits automatically, every open editor SHALL converge to the same text, and no conflict copy SHALL be created for those edits. Remote keystrokes SHALL appear in an open editor within one second on a healthy connection.

#### Scenario: Two people type in one paragraph
- **WHEN** Anna types at the start and Boris at the end of the same line
- **THEN** both editors show both insertions and the stored note contains both

### Requirement: Cursors and presence
While a shared note is open, the editor SHALL show other members' cursors and selections with their display names and colors, and SHALL list who has the note open. A member who closes the note or goes offline SHALL disappear within 30 seconds. Presence SHALL NOT be stored.

#### Scenario: Member leaves
- **WHEN** Boris closes the note
- **THEN** his cursor disappears from Anna's editor

### Requirement: Plain Markdown stays authoritative for files
The plugin SHALL keep `f.<fileId>` equal to the merged text after each compaction, so a member without the note open, a backup, or a client without live editing receives an ordinary Markdown file. Writing that text locally SHALL NOT be captured back as a new local edit.

#### Scenario: Closed note
- **WHEN** Anna and Boris edit a note that Vera has closed
- **THEN** Vera's file receives the merged text without a conflict copy

### Requirement: Edits outside the editor merge
A change to a live note that does not come from the bound editor, including an offline edit published as a file, SHALL be merged into the Yjs text as a diff against the last synced base and SHALL NOT overwrite concurrent edits.

#### Scenario: Offline edit
- **WHEN** Boris edits the note offline while Anna types online, and Boris reconnects
- **THEN** both changes are present in the result

### Requirement: Overlapping offline edits are kept aside
When a member reconnects with live typing made offline, the plugin SHALL compare the last fully published text, the member's version and the server's text. Changes to different text SHALL merge. When both sides changed the same text, the note SHALL switch to the server's text for everyone, the member's version SHALL be saved as a local-only note with their changes marked `==added==` and `~~removed~~`, and a notice SHALL link to it.

#### Scenario: Same sentence changed offline
- **WHEN** Boris rewrites a sentence offline that Anna rewrote online, and Boris reconnects
- **THEN** both see Anna's sentence and Boris gets a local note with his version highlighted

### Requirement: Durable and idempotent live updates
A local live update SHALL be persisted in the durable outbox before it counts as pending and SHALL stay until its KV put succeeds. Applying the same update or snapshot twice SHALL not change the text. Compaction SHALL never drop an update that is not in the snapshot.

#### Scenario: Restart before publish
- **WHEN** Obsidian quits after Anna types offline
- **THEN** her update is published after the next start and connection
