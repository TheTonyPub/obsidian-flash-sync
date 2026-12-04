## ADDED Requirements

### Requirement: Shared notes keep a checkpoint
For each synced Markdown note of the shared folder the plugin SHALL keep a checkpoint of the doc state and the Markdown it matched. The checkpoint SHALL change only when file and doc agree, and SHALL be persisted before the edit that depends on it counts as pending.

#### Scenario: Closed note edited on disk
- **WHEN** a note no editor holds changes on disk while another member edits it
- **THEN** both changes appear in the doc and no conflict copy or whole-file `modify` is created

#### Scenario: Checkpoint mismatch
- **WHEN** the checkpoint Markdown differs from what the doc exports
- **THEN** the edit follows the existing file path and the mismatch is logged without note content

### Requirement: Files are not overwritten while unmerged
The plugin SHALL NOT write doc text over a note whose file differs from its checkpoint. When a file edit cannot be merged and verified, the file SHALL stay unchanged, the doc text SHALL be written as a candidate note beside it, and the note SHALL be reported for review.

#### Scenario: File edited during a remote update
- **WHEN** the file changes after a remote doc update arrives and before it is written
- **THEN** the file is merged first and the write is skipped or redone from the merged doc

#### Scenario: Unverifiable merge
- **WHEN** the merged text does not equal the file text
- **THEN** the file is kept, a candidate note appears beside it and no data is dropped

### Requirement: Text notes of the shared folder are Yjs-first
Edits to text `.md` of the shared folder SHALL be recorded as doc updates in the live outbox and published as `y.` keys. `f.<fileId>` SHALL keep only path, tombstone, `fileId` and hash for these notes, and concurrent text edits SHALL NOT be merged there. A conflict copy SHALL be created only when a file cannot be merged into the doc.

#### Scenario: Concurrent edits, one member offline
- **WHEN** two members change the same line and one reconnects later
- **THEN** the doc holds a deterministic merge of both and no conflict is reported

#### Scenario: Idempotent replay
- **WHEN** the same update is applied or published twice
- **THEN** the note text is unchanged

#### Scenario: Rename and delete
- **WHEN** a note is renamed or deleted while it has pending doc updates
- **THEN** the updates stay attached to its `fileId` and the delete tombstone is kept
