# Current specifications

[Local publication consent](specs/local-publication-consent/spec.md) describes the commit metadata shown to reviewers, when Stet grants permission and what invalidates it. See [Local publication checks](../docs/publication.md) for the workflow.

| Current behavior | Source evidence |
| --- | --- |
| Full current message and attribution | [PublicationCard](../web/components/Publication.tsx), exact metadata section |
| Separate approval and intentional consent | [publication service](../src/core/publication/service.ts), `authorizePublication` and `expectConsent`; [tests](../test/publication.test.ts), ordinary approval and explicit consent scenarios |
| New immutable plan invalidates earlier consent | [service](../src/core/publication/service.ts), `preparePublication` and `planDigest`; [migration](../src/core/store/migrations.ts), `publication_plan_insert`; [test](../test/publication.test.ts), changed metadata scenario |
| Viewing does not publish | [card](../web/components/Publication.tsx), refresh and explicit controls; [service](../src/core/publication/service.ts), `showPublication`; [tests](../test/publication.test.ts), fresh gate preserves index/HEAD |

The [illustrated guide change](changes/refresh-illustrated-guides/proposal.md) tracks documentation and Firefox scenarios for the review workflow.

The [code navigation change](changes/add-code-navigation/proposal.md) is an experiment: following a name to its definition with the tree-sitter installed on the machine, as a module that is off until a repository switches it on. Its spec deltas add two capabilities, [code navigation](changes/add-code-navigation/specs/code-navigation/spec.md) and [module endpoints](changes/add-code-navigation/specs/module-endpoints/spec.md); they become current specifications when the change is archived.
