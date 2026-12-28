## REMOVED Requirements

### Requirement: Off until switched on

**Reason**: A working local installation should enable navigation without per-repository setup.
**Migration**: Existing `on` and `off` settings take precedence. Set `modules.nav` to `off` to retain the previous default.

## ADDED Requirements

### Requirement: Automatic code navigation

Stet SHALL treat an unset `modules.nav` as `auto`. In this mode it SHALL enable navigation when
tree-sitter can load and parse a sample with at least one grammar for which stet has definition rules.
It SHALL keep `stet nav status` available for diagnosis and SHALL NOT write the detected result to the repository.
A build without the module SHALL omit its settings, commands and routes.

#### Scenario: A working grammar

- **WHEN** tree-sitter can parse Kotlin and the repository has no navigation setting
- **THEN** the review offers navigation, the endpoints answer and `stet nav def` can follow Kotlin names

#### Scenario: No usable grammar

- **WHEN** the tool is missing, cannot load grammars, or no supported grammar works
- **THEN** the review omits the keys and marks, the module endpoints and definition command refuse requests, and `stet nav status` still reports the environment

#### Scenario: Override detection

- **WHEN** the repository explicitly sets `off`
- **THEN** no detection runs and both navigation commands and endpoints refuse requests
- **WHEN** the repository sets `on`
- **THEN** navigation stays available even if a lookup must explain a missing dependency
- **WHEN** the repository sets `auto` or unsets the setting
- **THEN** the next review load uses detection again
