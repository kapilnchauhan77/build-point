# Thread archive

Archive a thread to remove it from the active workspace and Fleet without deleting its messages, job history, provider sessions or send receipts. Restoring it brings back the same thread, with the same ID and last activity time. The project stays in the workspace.

## Before archiving

1. In **Share**, revoke every active invitation. Expired invitations are sealed during archiving so a clock adjustment cannot revive them.
2. Disable the thread's event bot. An enabled rule or a pending event blocks archiving. Rules on other threads can stay active.
3. Finish or cancel all queued and running tasks. A running external command checks for cancellation every half second. If a worker was interrupted, its lease can take up to one minute to expire. Archiving also checks that workers have released this thread's session locks. If one is still stopping, wait and try again. Failed, cancelled and interrupted tasks remain in the history. Restoring does not restart them.
4. If a paired phone should lose owner access permanently, use **End owner access** on the desktop. Archiving blocks access to the thread while it is archived. A still-valid owner session can access the thread again after restoration.

## Local owner interface

Send one JSON request per line to `build-point-core`. The guest channel rejects all three operations. Do not include an invitation token.

| Request | Successful response |
| --- | --- |
| `{"op":"archive","thread":7}` | `ok`, `thread` and `project` identify the archived thread. |
| `{"op":"archived"}` | `threads` contains archived thread summaries, most recently archived first. |
| `{"op":"restore","thread":7}` | `ok`, `thread` and `project` identify the restored thread. |

Optionally include the expected numeric `project` on archive or restore. A mismatched project fails. Repeating a successful change leaves the same state. On an error, keep the selection, show `error` and refresh after the issue is resolved.

The ordinary `list` and `fleet` operations omit archived threads and Fleet omits their tasks. A stale client cannot read, post, invite, approve, retry or dispatch work in an archived thread. Restore first to reopen it. Revoked invitations remain revoked. Issue new invitations if needed.

## Project task notifications

The local owner can send `{"op":"task_events","project":1}` to sample up to 256 recent completions, failures and expirations in one project. A guest or a request carrying an invitation token cannot use this operation. The response supplies job IDs, line IDs, project IDs, status and timing for the [event bot](../autopilot/README.md). It omits task content, credentials, leases, errors and paths. Outcomes are ordered by most recent activity, then descending job ID. Expirations use the lease deadline when it is newer than the last heartbeat. Active tasks, cancellations and archived threads do not occupy a slot.

## Storage and compatibility

Before upgrading, stop the app and its background services and back up the private profile. The first owner request upgrades the database to schema version 5 in a transaction. Version 4 added `archived_threads` for thread IDs and archive times. Version 5 adds `thread_logins` to remember the owner's login choices. Each provider starts with its most recently requested login on that thread, including a return to the default. These changes preserve thread, message, task, lease, session and receipt identities.

Guests can read and post notes on older supported profiles. Starting a new worker waits until the owner has upgraded the database by opening Build Point. A guest request cannot initiate the upgrade. Older binaries refuse version 5 profiles. To roll back, restore a matching pre-upgrade backup in a separate profile. Keep the newer profile intact to retain subsequent work. Do not manually lower the SQLite schema version.

The 0.6 preview adds an optional `desktop_drafts` table when the local owner first saves a draft. It keeps the body, selected targets, provider names and a version per thread. The owner desktop checks versions to avoid overwriting another window's edits. Opening a thread as a guest, worker or mobile client never returns the private draft. This extension is compatible with version 5. Older desktops ignore it.

The desktop creates an optional `desktop_subjects` table for automatically named agent drafts and side notes. It records the original thread and project identity, the local host alias, login choices and a reference to the first message sent from the owner desktop. It stores no message or draft text. Explicitly named and older threads keep their titles, including names such as `Codex 5`.

Only a local owner `list` request with a matching `subject_owner` can return a short `local_subject`. The project, title, permissions and logins must still match, and the thread must be active without an open invitation. The desktop uses this label when displaying local tasks. Fleet responses, guest views, archive entries and ordinary thread reads keep their existing titles. The database stays at version 5.

Run `blood test point --release --guard` and `blood lint point` from the native workspace. Archive tests use disposable profiles and in-memory databases.
