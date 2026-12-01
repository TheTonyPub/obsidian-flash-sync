## ADDED Requirements

### Requirement: fos stores one team S3 per shared vault
`fos vault storage set` SHALL store endpoint (HTTPS, no embedded credentials), bucket, region, access key ID and secret access key for one vault ID in a protected record (root-owned, mode 0600). The secret SHALL come only from a protected input file or a hidden prompt, never an argument, and SHALL NOT appear in output, JSON, logs or errors. `show` SHALL report the stored fields with the secret marked as stored; `clear` SHALL remove the record. `fos` SHALL NOT create buckets or test the keys.

#### Scenario: Set and show
- **WHEN** the operator runs `set` with a protected secret file and then `show`
- **THEN** the record exists with mode 0600 and `show` prints no secret

#### Scenario: Refused input
- **WHEN** the endpoint is not HTTPS, a field is missing, or the secret file is group-readable
- **THEN** nothing is stored and the error names the problem without the secret
