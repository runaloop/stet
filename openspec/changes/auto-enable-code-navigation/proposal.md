## Why

Reviewers with tree-sitter and a working grammar have to discover a hidden switch in every repository.
Machines without a working grammar should still have no navigation shortcuts in the review.

## What Changes

- Use `auto` for `modules.nav` unless the repository overrides it.
- Test the host with a built-in sample. Keep explicit `on` and `off` and leave repository settings untouched.
- Keep `stet nav status` available for diagnosis in automatic mode.

## Capabilities

### Modified Capabilities

- `code-navigation` uses the tool and grammars available to the process to decide whether to offer navigation.

## Impact

The module registry, CLI and review API use the same check. Opening a review can now start a local
tree-sitter process. The binary still contains no grammar or parser runtime.
