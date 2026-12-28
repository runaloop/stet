## Decisions

Only a module with a host check accepts `auto`. The server and CLI resolve it when deciding which page
features, endpoints and commands to offer. Reading configuration and classifying files remain synchronous
and never start a tool. An explicit setting takes precedence over detection.

Use the same language samples and environment as `stet nav status`. Stop at the first successful parse.
One working grammar enables the module. For a different language the existing lookup can still explain
how to install its grammar. Cache each probe by executable and grammar metadata, including failed probes,
so moving the pointer does not continually retry a broken library.

## Risks

The check can load a native grammar in a child process before the first jump. Keep the existing host-only
sources for the executable and grammars. Explicit `off` prevents both the check and the lookup.
