# code-navigation Specification

## Purpose
Follow a name to its definition in the tree of the version on screen. By default, navigation is available when Tree-sitter can parse a sample with a supported grammar.

## Requirements

### Requirement: Definitions are found in the tree of the version on screen

Stet SHALL look a name up in the tree of the commit shown, by its sha, reading the files from git and never from the working directory. A definition SHALL be a declaration at the level of the module or of a class; a declaration inside a function body SHALL NOT be one. A name that is a local or a parameter of the function around the line asked about SHALL be answered as that, with the line the function declares it on, and not with a definition of the same name elsewhere.

#### Scenario: A function called in the diff

- **WHEN** the reader asks for the definition of a name on a line of a file of the diff
- **THEN** stet parses that file as it is in the version of that side of the diff
- **AND** answers with the declarations of that name, each with its path, line and kind

#### Scenario: A local variable is not a definition

- **WHEN** a name is declared with `const` inside a function body and used on another line of that function
- **THEN** the lookup does not answer with that declaration
- **AND** not with a definition of the same name in another file either
- **AND** says that it is a local of that function, and on which line it is declared

### Requirement: The lookup goes by syntax in three steps

Stet SHALL look in the open file first, then in the files the open file imports, then in the whole tree, and SHALL stop at the first step that has a definition. A candidate of the last step SHALL count only when parsing the file shows a declaration there. Stet SHALL NOT infer types: a name is matched by name. A name that the line asked about declares itself, at the top of the file or inside a function, SHALL be answered as declared on that line and nowhere else.

#### Scenario: Through an import

- **WHEN** the open file imports the name from a relative path and that file declares it
- **THEN** the answer names that file and that declaration
- **AND** the rest of the tree is not searched

#### Scenario: Somewhere else in the tree

- **WHEN** the name is not declared in the open file and does not come in through an import
- **THEN** stet searches the files of the same language in the tree for the whole word
- **AND** answers with those where parsing shows a declaration of that name
- **AND** a line that only uses the name is not an answer

#### Scenario: The line declares the name itself

- **WHEN** a line of the diff declares a name with `const` inside a function, or binds it in a loop, a catch or a destructuring
- **AND** another file of the tree declares the same name at its top
- **THEN** the answer says that the line declares it, and names no other place
- **AND** the other names of the line are answered as usual

#### Scenario: Several definitions

- **WHEN** more than one declaration of the name is found
- **THEN** the page offers them as a choice, the open file and its directory first
- **AND** the CLI lists them all

### Requirement: The tool and its grammars come from the machine, never from the repository

Stet SHALL take the tree-sitter executable from `STET_TREE_SITTER`, else from the server's PATH, and the grammar directories from `STET_GRAMMARS`, else from directories of the user's data directory that stet, Neovim and Helix are known to use. Stet SHALL NOT load a grammar whose location comes from the repository's settings, from a file of the repository or from a request.

#### Scenario: The settings of the repository are not consulted

- **WHEN** a setting of the repository names a directory or an executable
- **THEN** stet does not look there for the tool or for a grammar

#### Scenario: A directory of the user's own

- **WHEN** `STET_GRAMMARS` names directories
- **THEN** they are looked in first, in the order given, before the known directories

### Requirement: Nothing is bundled and nothing is left behind

Stet SHALL run tree-sitter as it is installed: the binary SHALL NOT contain a parser runtime or a grammar, and the build SHALL gain no dependency. The file handed to the CLI SHALL be written in a private directory outside the repository and removed once the CLI has read it.

#### Scenario: After a lookup

- **WHEN** a lookup has finished
- **THEN** nothing of it is in `git status` or under `.git`
- **AND** the directory it parsed from is empty

### Requirement: A lookup that cannot work says why, and what to do

When a lookup cannot answer for a reason the reader can act on (no tree-sitter; one that cannot load a grammar; no grammar for the language; a grammar without rules in this build; a grammar that does not load; a file over the size limit; an extension stet does not know), stet SHALL return the reason and, where there is one, what to do about it, as data. The page, the CLI and the API SHALL show the same text.

#### Scenario: No grammar for the language

- **WHEN** the reader asks for a definition in a file of a language that has rules and no grammar was found
- **THEN** the answer names the grammar that is missing
- **AND** says how to add one with an editor's tree-sitter plugin and with the tree-sitter CLI, and which directory stet looks in without any setting

#### Scenario: The page shows it

- **WHEN** the lookup returns a reason with instructions
- **THEN** the page shows the reason in a toast and the instructions in a dialog that stays until closed

### Requirement: A grammar added is found without a restart

Stet SHALL look for the tool and for a missing or broken grammar again whenever a lookup cannot answer for that reason, so that one added while the server runs is used by the next lookup. A tree SHALL be parsed again when the grammar it was parsed with changed on disk.

#### Scenario: The grammar appears

- **WHEN** a lookup answered that the grammar was missing and the grammar file is then put into a directory stet looks in
- **THEN** the next lookup in that language uses it, with no restart of the server

### Requirement: The work of a lookup is bounded

Stet SHALL refuse to parse a file over 1 MB, SHALL read at most 30 candidate files and return at most 20 definitions per lookup, SHALL parse at most 4 files at a time, and SHALL kill the CLI when a parse takes longer than its limit. A file with syntax errors SHALL still be parsed: the CLI's exit status alone SHALL NOT be taken for a failure of the tool.

#### Scenario: A tool that hangs

- **WHEN** the CLI does not end within the time limit
- **THEN** the server kills it and the lookup answers that the tool failed
- **AND** the server keeps serving

#### Scenario: Broken source

- **WHEN** the file has syntax errors and the CLI prints a tree with error nodes
- **THEN** the lookup proceeds with that tree

### Requirement: The page jumps on `gd` and on a modified click

With the module on, the page SHALL run the lookup on `gd` in the diff of the Changes page and in the code of a thread's page, for the selected name, else the name under the pointer, else the name last clicked, else the names of the cursor line, and on Ctrl+click or Cmd+click on a name in the diff, a thread's code and a preview. A double-click SHALL keep finding the uses of the name.

#### Scenario: One definition

- **WHEN** the lookup has exactly one answer
- **THEN** the page opens the definition in the preview at its line, as a jump: `Esc` closes the preview and `Ctrl+O` returns to where the reader was

#### Scenario: Several names on the line

- **WHEN** the cursor line has more than one name and more than one of them has a definition
- **THEN** the page offers every definition as a choice before opening any

### Requirement: The page shows the one name the keys act on

Before a key is pressed, stet SHALL mark, wherever code is shown, the one name that `gd` and `gu` act on: the name under the pointer while the pointer rests on one that the lookup has a definition for, else the name last clicked. That mark SHALL be a tint with a solid underline, and two names SHALL NOT carry it at once. A name with no definition to go to (a local, a parameter, a name nothing declares) SHALL NOT be marked.

#### Scenario: The pointer rests on a name

- **WHEN** the pointer rests on a name of the code and that name has a definition
- **THEN** the name is marked as the one the keys act on, and after a moment a note beside it says where the definition is
- **AND** a name without a definition is not marked

### Requirement: A click on a name picks it for the keys

A plain click on a name that has a definition SHALL make it the name last clicked, until another click, a move of the cursor by the keys, `Esc`, a jump or a change of page; a choice closed without a jump SHALL NOT end it.

#### Scenario: A click on a name

- **WHEN** the reader clicks a name that has a definition and presses `gd`
- **THEN** stet goes to that name's definition without asking which name of the line was meant
- **AND** the mark of the click goes away with another click, a move of the cursor by the keys, `Esc` or a change of page

#### Scenario: The pointer and a click disagree

- **WHEN** a name is clicked and the pointer then rests on another name that has a definition
- **AND** the reader presses `gd` or `gu`
- **THEN** the name under the pointer is the one followed or searched for
- **AND** meanwhile the name last clicked is underlined with dots, and it is the one marked strongly again once the pointer has left the code

#### Scenario: Back from a jump

- **WHEN** `gd` went to the definition of the name last clicked, or a choice of definitions opened and one was followed
- **THEN** the mark of the click is gone, also when the reader returns to where the jump was made
- **AND** a choice closed without following one of its definitions leaves the mark

### Requirement: The names of the cursor line are underlined

On the line of the cursor every name that `gd` can follow SHALL be underlined with dots, save the one marked strongly; when no name is marked strongly and the line has exactly one name to follow, that name SHALL be underlined with a solid line and no tint.

#### Scenario: The line of the cursor

- **WHEN** the cursor of the keys stands on a line
- **THEN** every name of it that `gd` can follow is underlined, and nothing else is
- **AND** when no name is marked strongly and the line has exactly one name to follow, that name is underlined with a solid line

### Requirement: What a line has is asked once and kept

What a line has SHALL be asked of the server once per line and kept for the page. A lookup that cannot run SHALL mark nothing and say nothing, until the reader acts.

#### Scenario: Nothing to ask with

- **WHEN** tree-sitter or the grammar of the language is not on the machine
- **THEN** nothing is marked on hover, on click or on the line of the cursor, and no dialog opens
- **AND** `gd` and the modified click still say why

### Requirement: `gu` finds the usages of a name

With the module on, `gu` in the Changes page and in a thread's code SHALL find where a name is used, by the search of the whole word in all files that a double-click starts. The name SHALL be the selected one, else the one under the pointer, else the one last clicked, else the names of the cursor line that have a definition: one is searched at once, several are a choice.

#### Scenario: From a definition

- **WHEN** a definition is open in the preview, and the reader clicks its name and presses `gu`
- **THEN** the search of that word opens over all files, and its matches are marked

#### Scenario: Several names on the line

- **WHEN** `gu` is pressed on a line with more than one name that has a definition, none of them selected or clicked
- **THEN** stet asks which name to search for

### Requirement: The CLI gives the same answers

`stet nav status` SHALL report the tool found (path, version, whether it can load a grammar), the directories looked in, the grammars found and those that do not load, the languages that have rules, and the hints. `stet nav def <path>:<line> [--name <name>] [--at <ref>]` SHALL print what the page's lookup returns, at the latest version by default, and SHALL exit 2 when no definition was found.

#### Scenario: Status on a machine without tree-sitter

- **WHEN** `stet nav status` runs where no tree-sitter is found
- **THEN** it exits 0 and says that the tool is missing and how to install it

#### Scenario: A definition through the CLI

- **WHEN** `stet nav def web/keys.ts:438 --name findUsages` finds one declaration
- **THEN** it exits 0 and prints the path, line and kind of that declaration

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
