# Proposal

## Why

The illustrated manual predates several working review tools. Readers can follow comparisons but cannot see how to request a version guide, trace a fix, request old code or complete a review round.

## What Changes

- Audit every existing section against the current UI and execute its Firefox scenario.
- Add illustrated how-tos for the agent’s Guide tab, blame, restore requests, drafts/approval and resolve with a message; extend conversation coverage with file previews and message links.
- Correct stale labels, navigation and annotations selectively; keep correct screenshots.
- Make captures and browser evidence reproducible in isolated synthetic fixtures with an alternate output directory.

## Capabilities

### New Capabilities

- `illustrated-review-guide`: a navigable, source-accurate manual with reproducible illustrated review scenarios. This is a documentation contract, not new product behavior.

### Modified Capabilities

None. The local publication contract and existing pilot remain unchanged.

## Impact

Only docs/guide, scripts/guide and concise guide-generation instructions in CONTRIBUTING. No product source, dependencies, main specs or publication behavior changes. Screenshots use invented repository content and actual Firefox rendering.
