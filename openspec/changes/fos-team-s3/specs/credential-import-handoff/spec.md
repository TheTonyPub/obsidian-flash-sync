## ADDED Requirements

### Requirement: Member handoffs carry the team S3
A member handoff (`vault add|rotate --member`, `import --member`) SHALL include the vault's stored S3 fields. Without a stored S3 it SHALL be refused, for add and rotate before any credential changes, unless `--without-storage` is given, in which case the S3 fields are empty. Handoffs without `--member` SHALL be unchanged. The handoff size limit SHALL still apply.

#### Scenario: Invitation with S3
- **WHEN** an S3 is stored and the operator adds member anna
- **THEN** the invitation payload contains the endpoint, bucket, region, access key ID and secret

#### Scenario: Missing S3
- **WHEN** no S3 is stored and the operator adds member anna without `--without-storage`
- **THEN** the command fails with S3_STORAGE_REQUIRED and no user is created
