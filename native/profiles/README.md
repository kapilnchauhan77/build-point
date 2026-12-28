# Local accounts

`build-point-profiles` manages the account names offered by the desktop app. Each name points to an **existing, signed-in provider folder** on this computer. The worker passes the selected folder to Codex as `CODEX_HOME` or to Claude as `CLAUDE_CONFIG_DIR`. Registration reads directory metadata only. It neither signs in to a provider nor copies credential files.

Choose a short, recognizable name. Start with an ASCII letter or digit and use at most 48 letters, digits, underscores or dashes. Each provider has its own names. Leaving an agent’s account blank selects its default environment.

Select an existing absolute folder owned by the current user. The folder must have no group or other write permission. The selected folder itself must be a directory, and its canonical path is stored in the private app profile. Keep account folders separate from project directories. The worker refuses a selected account directory that overlaps the active project.

Wait for any work using an account to finish before removing it. Removal deletes only the reference. It leaves the provider folder and sign-in intact and **permanently retires the alias for that provider**. Choose a new alias for another account. Existing sessions and queued jobs cannot be silently assigned to the replacement through the manager.

## Local interface

Open **Accounts** with Ctrl+, or Command+, on Mac. Left and Right choose
Claude or Codex. Use arrow keys or Page Up and Page Down to browse aliases.
Press Enter on a login to select it for this thread. **Link login** opens
a form for a short name and a provider folder. Linking a new alias leaves
the current selection unchanged. **Retire** asks for confirmation and
initially focuses **Cancel**. To switch providers while composing, click
the current login below the draft.

In the desktop **Accounts** panel, select a login for an open thread or choose **Use default**. The host saves each provider choice independently. The next window that opens this thread restores those choices. Already open drafts, paired phones, running jobs and retries keep their own selections. Pair a phone again to change its accounts. The desktop blocks new work on a retired selection until you choose an available login. The worker also checks the selected reference before launch.

The local owner can send `{"op":"select_login","thread":7,"project":2,"agent":"claude","account":"team"}` to `build-point-core`. Use a blank account for the default login. A full owner thread read exposes the selected aliases in `claude_account` and `codex_account`, omitting defaults. These preferences apply to the desktop selector. Direct agent requests must still name their intended account explicitly. Guest reads never contain these fields.

Run the helper as the same user as the desktop app. The default profile is `~/.local/share/build-point-native`, with an absolute override in `BUILD_POINT_HOME`. Send a single JSON object followed by a newline on standard input. The process reads no command-line arguments. It responds with one JSON object containing `ok`, `error` and a sorted `accounts` list of `provider/name` strings. Account paths stay out of the response.

List all accounts, or include the optional `provider` field to list just one provider.

```json
{"op":"list"}
```

After the owner confirms, register a folder. Substitute the actual absolute location of the account folder.

```json
{"op":"add","provider":"codex","name":"work","path":"/absolute/path/to/account","confirmed":true}
```

After the owner confirms retirement, remove a reference. An optional nonempty `path` must match the stored canonical path.

```json
{"op":"remove","provider":"codex","name":"work","confirmed":true}
```

The manager uses owner-only `accounts/<provider>/<name>.path` files, and an empty `<name>.retired` marker survives reference removal. Existing private account directories under `accounts/<provider>/<name>` can appear in the list. The manager refuses to shadow or delete them. A stale reference remains removable even if its destination has been moved or deleted.

## Verification

From the native workspace, build the executable alongside the worker and run the disposable-profile tests.

```sh
blood build profiles.main --release -o build-point-profiles
blood test --engine native --release --guard -k 'Profiles '
blood lint profiles
```
