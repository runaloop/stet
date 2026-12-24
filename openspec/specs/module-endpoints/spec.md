# module-endpoints Specification

## Purpose
Let a module bring its own HTTP endpoints through the registries, the way it brings commands, settings, keys and actions, so that the core does not learn any module's name.

## Requirements

### Requirement: A module's endpoints are served under its id

`ModuleSpec.routes` SHALL declare endpoints of a module. The server SHALL serve each at `/api/<id><path>`, by its method, trying them only after the core's own routes did not match, and only while the module is on in the repository. A handler SHALL receive the context, the request, the URL and the parameters of its path, and not the server's state. Errors it throws SHALL be reported as the core's endpoints report theirs.

#### Scenario: While the module is on

- **WHEN** a request matches the path and method of a route of a module that is on
- **THEN** the handler's answer is returned as JSON

#### Scenario: While the module is off

- **WHEN** a request matches the path of a route of a module that is off in the repository
- **THEN** the server refuses it, naming the setting that switches the module on

#### Scenario: Not in the build

- **WHEN** the build was made without the module
- **THEN** the path is not a route, as any unknown path is not
