## ADDED Requirements

### Requirement: Stale conflicts can be refreshed
A conflict whose recorded server revision differs from the current one SHALL offer an explicit refresh. Refresh SHALL re-read the current server record and rebind the conflict's detection fields to it, SHALL record a history entry, and SHALL NOT change notes, the outbox or the server. Resolution actions SHALL keep their staleness checks and SHALL work on the refreshed conflict. A missing conflict copy SHALL NOT block refresh or marking resolved.

#### Scenario: Live note moved on
- **WHEN** a shared note's server revision advanced after its conflict was recorded and the user chooses Refresh
- **THEN** the conflict shows the current server version, and "Keep server version" or "Mark resolved" succeeds

#### Scenario: Disk text differs from the server
- **WHEN** the user refreshes, then marks resolved while the note on disk differs from the server text
- **THEN** the disk text is queued under CAS against the refreshed revision, and a failed CAS creates a new conflict instead of overwriting

#### Scenario: Copy was deleted
- **WHEN** the conflict copy file no longer exists
- **THEN** Refresh and "Mark resolved" work, and "Keep my version" reports that the copy is missing
