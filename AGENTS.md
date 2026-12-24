# For agents

stet is thread-first local code review between a human reviewer and a coding agent: a server with a web page, a CLI
and a terminal UI. Build and check a change as [CONTRIBUTING.md](CONTRIBUTING.md) says, and bring it to `main` as
[docs/delivery.md](docs/delivery.md) says: a branch, a pull request, CI on Linux and macOS, a merge without a merge
commit, then `git pull`. An OpenSpec change is archived after its pull request is merged.

- [docs/delivery.md](docs/delivery.md): how a change reaches `main`, and what comes after the merge.
- [CONTRIBUTING.md](CONTRIBUTING.md): setup, the checks, modules, conventions.
- [openspec/README.md](openspec/README.md): the current specifications, the changes in progress and how they are validated.
- [SECURITY.md](SECURITY.md): what the server runs, and where it comes from.
