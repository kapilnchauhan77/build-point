# Native worker

Install `build-point-worker` next to the regular executable `build-point-core`.
The core starts the worker when it queues work. Running the worker with no
arguments drains remaining jobs. Compatible read-only tasks can run together,
including agents selected in one message. Each active provider session has
one worker. A project writer waits for readers and excludes other tasks in
that project while it runs.

On the desktop, **Parallel** copies the current draft and selected logins
into a new private thread. The owner reviews and sends the copy separately.
Each provider then starts a fresh session. These threads keep agents
read-only for their lifetime, including later requests and guest messages
approved by the owner. This restriction applies to jobs. The owner can
still edit files in a writable project. Open **Fleet & tasks** to follow
individual jobs or cancel one by its task number.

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

The worker records a provider's session identifier when the first complete
identity event arrives and the worker still holds that job. If you cancel a
first turn after that point, an explicit follow-up uses that same identifier.
If you cancel before the provider returns an ID, the next message starts a
fresh session. Providers can reject an early ID if they never saved the
conversation. The worker reports that failure and leaves retry up to you.
Claude Code must support streaming JSON with verbose output. The worker
parses the stream locally and only publishes the final response.

To check for installed CLI tools, run `build-point-worker --providers` and
send one JSON line on standard input. Use `{"path":""}` for global discovery
or supply the absolute project directory to exclude local executables and
links into the project. The reply lists provider names under `available`.
The check does not start a provider, inspect a login or touch the queue.
An available executable still needs a working sign-in.

The worker checks PATH first, followed by common installation directories
and finally `$HOME/.local/share/build-point-native/providers/bin`. With an
explicit `BUILD_POINT_HOME`, the supplied PATH is the only search path.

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
Cancellation invalidates the lease immediately. The worker also checks
the exact lease every half second using a read-only database connection.
These checks do not extend the job or update its timestamps. When a
successful check runs past the next scheduled check, the worker can
service ready input or output once without waiting. A due lease renewal
still takes priority. When the lease is lost, the worker stops the
command's process group before
releasing the session lock. A replacement may wait briefly for that lock.
Cancellation cannot undo changes the command already made.
If a job fails or expires, inspect the workspace
before explicitly retrying. The worker does not replay a provider call
after losing its lease or its acknowledgment.

When you restore a workspace, an unreadable deadline or a truncated lease
marks the interrupted task as expired. Later tasks can proceed. Check any
partial edits before retrying. The worker checks the project, thread,
message and write permissions against the stored request. It also checks
the provider and account on owner posts. Owners can still approve a
separate provider for a guest message. If the task or the worker’s original
assignment no longer matches, the worker stops that task. Check the project
and permissions before sending a new request.

When a worker exits unexpectedly, the lease can take up to one minute to
expire. If other queued tasks are waiting on it, one worker stays available
to pick them up after expiry. The interrupted task itself still requires
an explicit retry. Temporary storage failures during completion cause the
worker to retry saving the same reply under the same lease.

## Offline verification

From `native/`, use `blood test worker`, `blood check worker` and
`blood lint worker`. Build the release entry with
`blood build worker.main -o <private-bin>/build-point-worker`.

To run the cross-platform smoke test, place the core and worker side by side.
Build `worker.smoke.main` as an executable in that same directory. Run it
without arguments, or use `--slow` to include concurrent provider turns,
cancellation and the replacement worker’s lock wait. The runner creates its own private temporary workspace and
copies itself under both CLI names. Its provider PATH contains only these copies.

For additional synthetic integration tests, build `worker.fixture.main` separately
as `codex` and copy that executable to `claude` in a disposable directory.
Use that directory alone as PATH, with a fresh HOME and BUILD_POINT_HOME.
The fixture accepts `BP-EXPECT-PROFILE=<directory-name>`, `BP-SLOW`,
`BP-FAIL` and `BP-MISMATCH` to exercise account selection, heartbeat
renewal, diagnostic redaction and session rejection. Keep fixture binaries
out of release packages.
