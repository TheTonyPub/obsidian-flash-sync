## ADDED Requirements

### Requirement: Queue state is kept per note
Outbox errors, retry counts and next attempts SHALL be tracked per `fileId`. A note that cannot publish SHALL NOT delay other notes, and the pending count SHALL separate notes waiting to sync from notes needing attention.

#### Scenario: One stuck note
- **WHEN** one note fails repeatedly and 24 others are queued
- **THEN** the 24 publish and the stuck note is listed with its own error

#### Scenario: Restart
- **WHEN** the plugin restarts with queued edits
- **THEN** every edit is still pending and none is reported synced until the remote write succeeds
