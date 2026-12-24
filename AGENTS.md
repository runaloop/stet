# For agents

stet is thread-first local code review between a human reviewer and a coding agent: a server with a web page, a CLI
and a terminal UI. Build and check a change as [CONTRIBUTING.md](CONTRIBUTING.md) says, and deliver it as
[docs/delivery.md](docs/delivery.md) says.

A change is delivered only by an explicit approval, asked for once the pull request is ready, and one approval is
the whole chain: the merge, the archive of its OpenSpec change and the updated local build, with one report at the
end and no questions inside. The default is a pull request merged by `gh`; merging into `main` by hand is done only
when the approval says so. Do not wait for the macOS job, and rerun a red check outside the change only once.

- [docs/delivery.md](docs/delivery.md): from approval to `main` and the updated local build, by `gh` or by hand.
- [CONTRIBUTING.md](CONTRIBUTING.md): setup, the checks, modules, conventions.
- [openspec/README.md](openspec/README.md): the current specifications, the changes in progress and how they are validated.
- [SECURITY.md](SECURITY.md): what the server runs, and where it comes from.
