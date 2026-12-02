# Design

## Context

See proposal.md for the coverage gaps. Existing scripts use synthetic repositories and Firefox BiDi; the manual is one English Markdown page.

## Goals / Non-Goals

**Goals:** retain that canonical manual and extend its existing annotation style; make every important gap’s disposition explicit in the audit evidence.

**Non-Goals:** product changes, dependency upgrades, terminal UI screenshots, wholesale documentation migration or accepting the separate publication pilot.

## Decisions

- Capture the guide against the published product revision. Keep screenshots and tests for local feature changes with those changes.
- Stage the full screenshot sweep in an alternate output directory, then retain only useful corrected/new images. Replacing every PNG would obscure meaningful changes with timestamp churn.
- Add small synthetic workflows for drafts/approval/resolve, agent guides, blame/restore and message links. Use UI actions and behavioral assertions, not screenshot-existence tests.
- Record the full section inventory, observed results and limitations outside public how-to text. Keep specs about documentation guarantees, with instructions in the manual.
- Keep OpenSpec’s comparison-specific guidance scoped to its own change; unit/API product coverage is inapplicable to this documentation change. Browser scenario checks and type checking cover the edited tooling.

## Risks / Trade-offs

- Dynamic ages and viewport geometry can vary → inspect images and validate annotation bounds; do not claim pixel identity.
- A passing capture can miss behavior → assert the resulting draft, review verdict, navigation or code provenance.
- Shared fixtures can disturb other work → use task-owned scratch paths and serial Firefox runs; close only owned processes.
- The aggregate dependency audit already fails → record it explicitly without upgrading dependencies or waiving the check.
