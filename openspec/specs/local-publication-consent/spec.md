# Local publication consent

## Purpose

Describe the existing boundary between inspecting exact local commit metadata, approving code,
and intentionally authorizing one local commit. This is a minimal source-verified contract.

## Requirements

### Requirement: Display exact current commit metadata

The publication card SHALL display the current plan's full commit message and the name and email of both its author and committer before publication consent.

#### Scenario: Inspect a prepared plan

- **WHEN** a prepared local commit plan is displayed in the review UI
- **THEN** the reviewer can read its full message, author name and email, and committer name and email

### Requirement: Code approval and publication consent are separate

Ordinary code approval SHALL NOT grant publication permission. Local commit consent SHALL require explicit selection of the commit action and intentional authorization bound to the plan digest, version ID and eligibility revision.

#### Scenario: Approve code normally

- **WHEN** a reviewer submits ordinary code approval
- **THEN** no publication grant is created by that approval

#### Scenario: Intentionally authorize a commit

- **WHEN** the reviewer selects the commit permission and submits valid consent for the displayed plan
- **THEN** Stet approves the named version and grants one local commit for that exact plan
- **AND** the consent action does not execute the commit

### Requirement: A new immutable plan invalidates earlier consent

Preparing another plan in a review SHALL create a distinct immutable plan with a new digest and invalidate earlier publication consent for that review. The new plan SHALL require fresh intentional consent; the UI's selection SHALL NOT transfer to a different digest.

#### Scenario: Change only the commit message

- **WHEN** an author prepares another plan with a different commit message for the same reviewed version
- **THEN** the earlier grant no longer authorizes publication
- **AND** the new plan has a different digest and no inherited permission
- **AND** the UI requires a fresh selection for the new digest

### Requirement: Inspection does not publish

Viewing a publication plan or inspecting its gate SHALL NOT grant permission, stage files, create an authored commit or move authored branch refs.

#### Scenario: Open the publication card

- **WHEN** the reviewer opens the publication card or refreshes its displayed state
- **THEN** inspection does not authorize or execute a commit
- **AND** the user's staging state and authored branch refs remain unchanged
