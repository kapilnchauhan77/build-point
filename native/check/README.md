# Explicit local owner checks

In a writable local project, choose **Checks** above a file, in Files
or in Tasks. You can also open
**Project checks** from the command palette. Enter one command, select
the time limit and choose **Review command**. Check the displayed folder
and each argument. Click **Run check** or focus it and press Space.
Enter can request a preview, but cannot start a command.

When you come from a project file in a thread, its name and line number
appear next to **Project checks** on completed results. Select that link
or press Ctrl+Shift+L to reopen the file. A narrow window may show just
the file icon. Build Point reads the latest version from disk and restores
your selection if the file still matches. Use **Back to check** to resume
the result and its own selection.

Below a project file, the editor shows excerpts of the latest two runs
of the same command in this thread when space permits. A diagnostic such
as `FAIL` takes priority over the summary count. **Logs** reopens the
saved check without starting a review. File locations and common failure
labels get visual emphasis without changing the text you copy. Only the
command's exit status determines the result. The last result can predate
your edits. A guest cannot review or run a local check.

Press Ctrl+Shift+R in the edited file or choose **Save & review** beside
**Save**. In narrow windows or with a selection, look under the source.
This saves the file and opens the previous command for review.
A conflict or a warning stops the
transition. To save without opening a review, press Ctrl+S. On a saved
file, Ctrl+R opens the review without changing the file.

When there is room for the full plan, a **Saved snapshot** can show up
to three short lines near the cursor. This is the version you just saw.
The file can still change on disk. The snapshot stays out of the command,
run history and shared thread. Read the directory and arguments before
choosing **Run check**.

Press Escape to cancel. Leaving the page also requests cancellation.
The result supports search, selection and copying. In a thread, **Add to
draft** appends the selection to a private draft for review. **New thread**
opens a separate draft with just the selected output and its line numbers.
Choose agents and review the draft before sending. Check for secrets.

Choose **Review changes** to see Git changes and open a diff. **Back to
check** restores the completed result with its search and selection.
Ctrl+Shift+J switches between the two views. Use Command on macOS.
Returning does not run the command again. Choose **Review rerun** or press
Ctrl+R on a finished check to review the command and directory again. You
still need to choose **Run check**.

When you review the same command again, up to two earlier results from
this thread appear above the new folder and arguments. Long argument
lists take priority over earlier output. Check the plan, then click
**Run check**. To use the keyboard, press Ctrl+R again to focus
**Run check**, then press Space to confirm. The shortcut alone never
starts a process.

On completed checks, up to two summaries show the last
lines of neighboring runs above the current result. Choose **See previous**,
**See latest** or a run number to search or quote a different result.
Changing the command or timeout begins a fresh comparison.

Choose **Recent checks** or press Ctrl+Shift+H to see up to six completed
checks for this thread, including earlier commands. Each entry includes
the command, status, elapsed time and up to 128 KiB of output. Very long
logs with many short lines open in sections. The numbered controls reach
each check. Find searches the visible section. For a completed result,
select lines within a single output to quote those lines in a draft.
Copying a broader selection can include command arguments. Review it
before sharing. Escape closes Find, then returns you to your selection.

This history lives in memory. Clear it with the trash icon on the result
or command screen. Switching threads, losing access or closing the window
also clears the outputs. Live progress, approvals and cancelled attempts
stay out of **Recent checks**.

For two consecutive complete checks with different outcomes, a caption
shows the change from failed to passed or back. It names up to three
cases when both outputs contain matching, unambiguous `PASS` and `FAIL`
labels. The caption stays outside the text you copy or send to a draft.

If both runs pass, **New pass** names a check that appeared in the second
list. A check can start printing its name without a change in coverage.
The caption requires two complete lists of up to 128 unique `PASS` or
`PASSED` names, each with a matching total such as `6 of 6 passed`. If a
name disappears, a total is missing or the output is truncated, compare
the original output instead.

When you switch threads in the same local project and window, an empty
check offers **Review last command** or Ctrl+R. This keeps the previous
command text and time limit in memory, including any arguments you typed.
**Project** shows up to three outcomes for that exact command and time
limit, oldest first. Only these status marks and the command settings
carry over. The editor in the other thread shows the command in place
of the previous thread’s output.
Keep secrets out of command arguments. **Forget** removes this shortcut.
Changing projects, losing write access and closing the window also clear
it. Output stays in the original view until you switch threads. Approval
never transfers. Read the new review and choose **Run check** to proceed.

The build includes the private sibling executable build-point-check.
It has no core operation, remote transport, guest endpoint, worker job
or agent tool. It does not read commands or suggestions from a project,
a message or any settings file.

## Desktop contract

Spawn the helper with no arguments, piped stdin and stdout, and no
terminal. Use a new process for every check. Each frame is one UTF-8 JSON
object followed by LF. Do not pipeline requests. See
../wire/src/check.blood for the typed fields and defaults.

1. Within 15 seconds write a preview request such as
   {"op":"preview","project":7,"command":"python3 -m unittest discover","progress":true}.
   A preview accepts a registered writable project ID and explicit
   owner-entered text. It never executes a program. An optional timeout_ms
   between 1000 and 600000 sets the run budget. Zero chooses 120000.
2. Read a ready frame. Display the complete canonical cwd and each argv
   element separately, preserving quotes, spaces and empty arguments.
   argv[0] is the resolved installed program. Show the
   timeout and warn that the program can change files, run repository
   scripts and access the network with the owner's privileges. A changed
   selection or edited input needs a fresh preview.
3. Only after explicit owner confirmation write {"op":"run","ticket":"..."}
   with the fresh ticket from this process. Never add a command or path.
   A valid preview waits up to 120 seconds for confirmation. Without a
   reply it emits expired and exits. A rejected ticket ends the session.
4. Keep stdin open and drain stdout continuously. With progress enabled,
   running frames carry replaceable snapshots of the latest 128 bytes
   about every 400 ms. At most 320 progress frames of at most 512 bytes
   each are attempted. A full pipe drops progress without blocking.
   Replace those previews with the authoritative terminal frame.
5. To cancel, close stdin or write {"op":"cancel"}. Any input during a run
   cancels it. Keep draining stdout until the terminal frame and EOF. Let
   the helper stop and reap its child group. Killing the helper directly
   can strand a separate process group.

The terminal state is passed, failed, cancelled, timed_out, limit, expired
or error. Use state to distinguish these outcomes. A nonzero code or
signal describes a failed child. Only a passed result means success. An ordinary
completed exchange exits the helper with status zero even when the check
failed. Every input frame is limited to 16 KiB. Allow up to 1 MiB per
ready or terminal frame. Both have a three-second delivery deadline.
If the stream terminates early, lacks a complete terminal frame or has
a nonzero helper exit, report an unconfirmed outcome. Never retry a
possibly launched command automatically.

## Language and trust limits

Space separates literal arguments. Single and double quotes group text.
A backslash quotes one character outside single quotes. Empty quoted
strings and adjacent segments are preserved. Shell operators, globbing
and substitution syntax must be quoted to pass as literal text. No shell,
expansion or implicit command chaining is added. The line accepts up to
2048 UTF-8 bytes and 64 words, including the program name. The first word
must be a bare installed program name. Paths and environment assignments
are rejected there.

The helper reopens the owner registry, verifies the project identity and
writable flag, takes the worker's exclusive project lock and checks
the selected binary again. It keeps a no-follow directory descriptor
through confirmation and enters it before spawning. The command inherits
a fixed environment, null stdin and one merged output pipe. PATH uses
existing locations from /opt/homebrew/bin, /usr/local/bin,
/usr/local/go/bin, /usr/bin and /bin outside the selected project.
There is no inherited PATH, SSH agent, provider credential, custom profile
or user tool shim. HOME is /dev/null. Programs needing a writable home,
a login shell, custom PATH or personal cache configuration may fail.

Output is plain text with invalid UTF-8 replaced and terminal controls
removed. The final frame retains up to 128 KiB of recent output and sets
truncated if clipped. The helper stops the group when output exceeds
8 MiB. The helper stores no commands, tickets or transcript on disk.
Never log or automatically share argv, tickets or results. A selected
program can print sensitive text, create its own files or run arbitrary
code. Even npm test can invoke a shell through a project script.

This is owner-privileged execution. The preview confirms the requested
action. The helper runs without a sandbox, and other programs with the
same OS identity can also invoke it. Installation directories and the owner desktop must be trusted.
Checks cannot prevent external edits to scripts, packages or interpreters
after review. Process-group cleanup covers ordinary descendants. A child
that deliberately starts a separate session can escape it. Never offer
this action to guests, agents or remote and background automation.

## Testing

Run blood test -k checks. using the usual native workspace toolchain.
Run python3 -IB test/integration.py /path/to/build-point-core
/path/to/build-point-check from this directory for process-level tests.
Use a disconnected test environment with system Python and optional Node.
The fixture constructs only temporary projects and a temporary profile.
It tests identity changes, request denial, quoting, cancellation, timeouts,
output limits, blocked progress delivery and the ordinary test runners.
