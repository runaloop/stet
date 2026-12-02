# Spec Delta

## Purpose

Help reviewers discover and repeat Stet’s implemented review workflows through a navigable illustrated manual.

## ADDED Requirements

### Requirement: Accurate and navigable illustrated scenarios
The manual SHALL link its illustrated scenarios from its contents and use current UI wording, real screenshots and explicit limits for the behavior it describes.

#### Scenario: Follow a review workflow
- **WHEN** a reader chooses a topic from the manual’s contents
- **THEN** its instructions and annotated screenshots explain the implemented workflow with enough surrounding context to locate the controls
- **AND** every referenced local image and section exists

### Requirement: Reproducible illustrated evidence
Maintainers SHALL be able to regenerate illustrated scenarios on synthetic repositories and verify their documented state transitions without using personal repositories.

#### Scenario: Retake an affected section
- **WHEN** a maintainer runs the documented section capture command against the current source
- **THEN** it exercises the scenario in a real browser, checks the relevant UI state and writes the illustrated assets
- **AND** its temporary browser and server resources are released
