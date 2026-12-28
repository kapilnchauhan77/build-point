# Context bots

Build `autopilot.main` as `build-point-autopilot` beside `build-point-core`.
This owner-only helper uses the same private directory as the core. Nothing
runs until an owner enables a rule and starts a pass or watcher.

## Owner commands

Pass one JSON request on stdin and read one JSON response on stdout. For
example, to follow Git and project task changes in thread 7, use

```json
{"op":"configure","thread":7,"enabled":true,"events":["head","failed","completed"],"agents":["review","navigator"]}
```

Only the selected thread receives the notes. A note is visible to everyone
who can read that thread. Choose a destination with the intended audience.

| Request | Action |
| --- | --- |
| `{"op":"list"}` | Return the saved rules and their enabled status. |
| `{"op":"run"}` | Check enabled rules once. The command-line option `--run` does the same. |
| `{"op":"context","thread":7,"client":"release-27","body":"Freeze approved."}` | Add a plain owner note to an enabled thread. Reuse the same client ID when retrying. |
| `{"op":"configure","thread":7,"enabled":false}` | Disable the rule and discard any unsent notice. |
| `{"op":"remove","thread":7}` | Delete the rule. |

Responses contain `ok`, `error`, `rules`, `posted`, `revision` and `skipped`.
Each rule contains `thread`, `enabled`, `events` and `agents`. Configure takes
the full rule. An empty events list permits manual context only. Client IDs
use 1–80 ASCII letters, numbers, underscores or hyphens. Context notes
accept up to 2,048 bytes of UTF-8.

## Watch behavior

Start `build-point-autopilot --watch` to check every five seconds. One
watcher holds the profile lock. Additional watchers exit quietly. The
watcher exits when no automatic rules remain enabled. Restart it to resume
saved rules after quitting. The profile defaults to
`$HOME/.local/share/build-point-native` or an absolute `BUILD_POINT_HOME`.

Enabling a rule captures a baseline without posting old events. A Git
change reports only the new 12-character HEAD prefix. Only Git changes
can start agents, and only the offline `review` and `navigator` agents are
allowed. A task notice counts completed, failed or expired jobs across the
selected project. It never quotes prompts, replies, account names, paths
or error text. Jobs started by these rules are excluded.

Each pass reads up to 256 recent completions, failures and expirations
per watched project. Queued jobs can fill the 80 visible Fleet rows without
hiding those outcomes. Rules in the same project share the same sample.
Cancelled tasks and archived threads are excluded. A task that finishes
and retries between checks can lose its intermediate result. More than
256 outcomes between checks can also leave older results out of the note.

Each pass posts at most four notes. Each of at most 16 rules coalesces
changes for 30 seconds after a post. A moved or replaced project is
skipped until its owner reviews it.

The private `autopilot.json` checkpoint is atomically replaced with mode
`0600`. It stores a pending event before posting. On restart a pending
event reuses its original receipt, preventing duplicate notes and jobs.
