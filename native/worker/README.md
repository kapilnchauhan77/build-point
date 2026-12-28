# Native worker

Install `build-point-worker` next to the regular executable `build-point-core`.
The core starts the worker when it queues work. Running the worker with no
arguments drains any remaining jobs and exits when no job is ready.

## Choose an agent

| Agent | What it does |
| --- | --- |
| `navigator` | Counts project files, source files and test files. Recognizes common build manifests. |
| `review` | Adds staged Git change totals and checks source files for possible conflict markers, trailing whitespace and TODO or FIXME lines. |
| `claude` | Runs Claude Code in print mode with Read, Glob and Grep. Shell commands, editing, slash commands and hooks are disabled. |
| `codex` | Runs Codex CLI in its read-only sandbox. Only projects explicitly marked writable by their owner use workspace-write. |

The two local agents work offline. They return counts and known build-file
names. Hidden files, symbolic links and common generated directories are
skipped. Scans are limited to five levels below the project root, 128
directories and 4,000 entries. Review reads up to 128 KiB per source file
and 4 MiB total. Its Git summary covers the staged index. The source scan
uses current files, including unstaged work.

The two CLI agents use the installed provider and may send data to its
service. Put the executable on the app's PATH outside the project directory.
Each combination of thread, agent and account keeps its own provider session.
If an existing session cannot be resumed, the job fails.

## Add a local account

Leave the account blank to use the provider's normal sign-in. For a named
account, choose an alias of at most 48 ASCII letters, digits, hyphens and
underscores. Start it with a letter or digit.

The profile root is the absolute directory in `BUILD_POINT_HOME`, or
`$HOME/.local/share/build-point-native` on Linux and macOS. Inside this
root, create `accounts` and the provider subdirectory, such as
`accounts/claude`, with permissions `0700`. Configure each alias one of
two ways.

* **Use an existing login.** Create a private file such as
  `accounts/claude/work.path` with mode `0600`. Its single line is the
  absolute, canonical path to the Claude configuration directory. Supply
  the directory path alone, without quotes, environment variables, a
  trailing slash or a credentials file. The target must be an existing
  directory outside the project and must not be writable by other users.
* **Create a separate login.** Create the directory
  `accounts/claude/work` with mode `0700`. Set `CLAUDE_CONFIG_DIR` to
  its absolute path in your terminal, start `claude` and sign in through
  the provider. For Codex, use `accounts/codex/work`, set `CODEX_HOME`
  to that directory and run `codex login`.

Choose a login separately for Claude and Codex in the app. A missing,
retired or invalid alias stops that job. The worker also rejects an alias
with both a mapping and a dedicated directory. It never switches a failed
alias to the default login or passes API keys from the app environment.

For local core requests, `post` and `approve` accept `claude_account` and
`codex_account` for the selected agents. A blank value uses that provider's
default login. Older clients can use `account` for a common alias across the
selected providers. Use just one form. Include the same agent and account
selections when resending an unconfirmed post with its original client ID.

Guests cannot select accounts or start provider jobs. An owner approving a
guest message for Codex in a writable project must review the exact message
and explicitly set `write` to `true`. That flag cannot grant write access in
a read-only project.

## Recovery

A worker renews its lease every 12 seconds while an external command runs.
Cancellation invalidates the lease immediately. A running CLI stops at
the next renewal. A replacement may wait briefly for the previous process
to release its lock. If a job fails or expires, inspect the workspace
before explicitly retrying. The worker does not replay a provider call
after losing its lease or its acknowledgment.

## Offline verification

From `native/`, use `blood test worker`, `blood check worker` and
`blood lint worker`. Build the release entry with
`blood build worker.main -o <private-bin>/build-point-worker`.

To run the cross-platform smoke test, place the core and worker side by side.
Build `worker.smoke.main` as an executable in that same directory. Run it
without arguments, or use `--slow` to include cancellation and the replacement
worker’s lock wait. The runner creates its own private temporary workspace and
copies itself under both CLI names. Its provider PATH contains only these copies.

For additional synthetic integration tests, build `worker.fixture.main` separately
as `codex` and copy that executable to `claude` in a disposable directory.
Use that directory alone as PATH, with a fresh HOME and BUILD_POINT_HOME.
The fixture accepts `BP-EXPECT-PROFILE=<directory-name>`, `BP-SLOW`,
`BP-FAIL` and `BP-MISMATCH` to exercise account selection, heartbeat
renewal, diagnostic redaction and session rejection. Keep fixture binaries
out of release packages.
