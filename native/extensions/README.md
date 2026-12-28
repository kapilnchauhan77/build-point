# Local skills and plugins

Build `extensions.main` as `build-point-extensions`. This helper is for the
local owner. Never forward guest requests or model-generated instructions to
it. Send one JSON request on standard input and read one JSON response on
standard output. The executable takes no arguments.

| Example request | Result |
| --- | --- |
| `{"op":"list"}` | Up to 512 names of each type, sorted without skill contents. |
| `{"op":"skill","name":"review"}` | Preview a single local `SKILL.md` as plain text. |
| `{"op":"plugin","name":"summarize","input":"Example","confirmed":true}` | Run the trusted executable once after explicit owner confirmation. |

Every response has `ok`, `error`, `skills`, `plugins` and `text`. Unused fields
are empty strings or arrays. Render previews and results as untrusted text.
The helper never posts them to a thread or starts a model. Names use 1–96
ASCII letters, digits, dots, underscores or hyphens. Begin with a letter or
digit and avoid consecutive or trailing dots.

## Skill locations

Set `BUILD_POINT_HOME` to an absolute, canonical private directory or use
`$HOME/.local/share/build-point-native`. The profile must have mode `0700`.
The first matching skill directory wins in this order.

1. `$BUILD_POINT_HOME/skills` in the chosen profile
2. `$HOME/.codex/skills`
3. `$HOME/.claude/skills`
4. `$HOME/.agents/skills`

Each skill has a direct child directory such as `skills/review` containing
`SKILL.md`. Discovery checks metadata. Preview reads at most 128 KiB of UTF-8
text. It never opens adjacent files or acts on instructions. Directories and
files must belong to the current user and deny write access to group and
others. Use canonical paths without symbolic links and regular files without
additional hard links.

## Installing a trusted plugin

Create a `plugins` directory with mode `0700` inside the profile. Place the
approved Linux or macOS native executable directly inside it, for example
`plugins/summarize`. Use mode `0500` or `0700`, current-user ownership, no
links and a maximum file size of 64 MiB. Discovery checks the executable
header. The operating system decides whether the binary can run.

**A plugin runs with your operating-system privileges.** Only approve code
you trust to access your files and network. The helper does not sandbox it.
Show the owner the local plugin name and exact input and request confirmation
on every invocation. The helper accepts no commands, arguments, URLs or
paths as plugin names.

The child receives up to 16 KiB of UTF-8 text on stdin and may return up to
64 KiB on stdout. Text must exclude NUL bytes. The child starts with a
minimal environment, system-only search path and an empty private temporary
directory as its working directory, home and temporary root. The helper
discards stderr, stops the process group after five seconds, and removes
the temporary directory when it exits. Failure responses omit child output.

## Offline tests

Run `blood test extensions`. Build `extensions.smoke.main` separately as
`bp-extensions-smoke` beside `build-point-extensions` and run it without
arguments. It copies itself into a synthetic profile as a disposable test
plugin. The checks cover confirmation, environment, stdin, output limits,
timeout, failure redaction and directory cleanup. No installed plugins or
user skill files participate.
