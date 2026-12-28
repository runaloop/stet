# Current specifications

[Local publication consent](specs/local-publication-consent/spec.md) describes the commit metadata shown to reviewers, when Stet grants permission and what invalidates it. See [Local publication checks](../docs/publication.md) for the workflow.

| Current behavior | Source evidence |
| --- | --- |
| Full current message and attribution | [PublicationCard](../web/components/Publication.tsx), exact metadata section |
| Separate approval and intentional consent | [publication service](../src/core/publication/service.ts), `authorizePublication` and `expectConsent`; [tests](../test/publication.test.ts), ordinary approval and explicit consent scenarios |
| New immutable plan invalidates earlier consent | [service](../src/core/publication/service.ts), `preparePublication` and `planDigest`; [migration](../src/core/store/migrations.ts), `publication_plan_insert`; [test](../test/publication.test.ts), changed metadata scenario |
| Viewing does not publish | [card](../web/components/Publication.tsx), refresh and explicit controls; [service](../src/core/publication/service.ts), `showPublication`; [tests](../test/publication.test.ts), fresh gate preserves index/HEAD |

[Code navigation](specs/code-navigation/spec.md) follows a name to its definition in the tree of the version on screen, with the tree-sitter installed on the machine. It is the module `nav`: experimental, and off until a repository switches it on (`stet config set modules.nav on`). How it reads is in [docs/ui.md](../docs/ui.md); the commands are in the [CLI reference](../README.md#cli).

| Current behavior | Source evidence |
| --- | --- |
| A name is looked up by its name: in the file, in what the file imports, then anywhere in the tree | [defs](../modules/nav/defs.ts), `definitionsIn`; [langs](../modules/nav/langs.ts), `definitions`; [tests](../modules/nav/defs.test.ts), the three steps and every reason a lookup cannot run |
| The tool and its grammars come from the environment and from the directories of the user's editors, never from the repository | [engine](../modules/nav/engine.ts), `Engine` with `STET_TREE_SITTER` and `STET_GRAMMARS`; [tests](../modules/nav/engine.test.ts) |
| The page marks the one name that `gd` and `gu` act on, and a jump consumes the click | [web](../modules/nav/web.tsx), `go`, `uses` and `paint`; [tests](../modules/nav/web.test.tsx) |
| Off until switched on: the endpoints, the keys and the marks answer only then | [core](../modules/nav/core.ts), `experimental`; [api](../src/server/api.ts), `moduleRoute`; [tests](../modules/nav/core.test.ts), the endpoints through a running server |
| The CLI gives the same answers | [core](../modules/nav/core.ts), `defsText` and `statusText`; [status](../modules/nav/status.ts); [tests](../modules/nav/status.test.ts) |

[Module endpoints](specs/module-endpoints/spec.md) let a module bring its own HTTP endpoints, served under `/api/<id>/` only while the module is on in the repository. `nav` is the only module that has any.

| Current behavior | Source evidence |
| --- | --- |
| A route of a module is served after the core's own routes did not match, with parameters and errors as the core's | [api](../src/server/api.ts), `moduleRoute`; [module](../src/core/module.ts), `ModuleSpec.routes`; [tests](../test/modules.test.ts), a module's endpoints |
| A route of a module that is off names the setting that switches it on; a build without the module has no such route | [api](../src/server/api.ts), `moduleRoute`; [tests](../test/modules.test.ts), a module's endpoints |

The [automatic navigation change](changes/auto-enable-code-navigation/proposal.md) replaces the manual default with a check for a working tree-sitter grammar.

The [illustrated guide change](changes/refresh-illustrated-guides/proposal.md) tracks documentation and Firefox scenarios for the review workflow. The code navigation change is archived: [its proposal](changes/archive/2026-12-24-add-code-navigation/proposal.md), with its design and tasks.
