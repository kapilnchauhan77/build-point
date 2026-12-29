# Build Point on a phone

The optional `build-point-mobile` process serves one thread per browser session. **Pair your own phone** to send messages, run agents, approve guest requests and monitor or cancel tasks. **Share an invitation** to let someone else read or contribute under the permissions you choose. An invitation never grants owner controls.

The server and permission checks run in Blood on the computer that owns the project. The phone uses HTML forms and CSS without JavaScript.

## Try the mobile site on this computer

1. Open a thread, choose **Tools → Mobile control**, then **Start server**.
2. Choose **Open private window**. Build Point opens [the local mobile site](http://127.0.0.1:6779/mobile/) in a separate, temporary browser. Choose **Phone** for a narrow page. This trial uses the actual thread and permissions. Anything you post or approve takes effect.
3. Return to **Mobile control**, check the thread and accounts, then choose **Copy owner code**. This ends any previous owner session and cancels any unused code. Keep the code private.
4. Check the local address in the private window. Paste the code into the password field within two minutes and choose **Open thread**. The code works once. You can see your paired thread without sending a message or starting a task.
5. Choose **End owner access** on the desktop to revoke the owner code, session and pending confirmations. Reload the private window to see the sign-in screen. You can also choose **Sign out** in the paired window. Close the private window when finished.

**Stop server** ends all mobile sessions. Existing guest invitations remain valid when you restart the server. Revoke individual invitations in **Share**. Closing a browser window alone does not revoke access or stop tasks.

## Connect the phone

1. On the host, open the thread in Build Point. In **Mobile control**, start mobile access. Alternatively, run `build-point-mobile` in the foreground as the same local account with the same app profile. Keep the service running while the phone is connected.
2. On the phone, use a trusted SSH client and an existing authorized account on the host. Verify the host key. Configure a local TCP forward from `127.0.0.1:6779` on the phone to `127.0.0.1:6779` on the host. An OpenSSH client can use the following command with its existing host alias in place of `YOUR_HOST`.

   ```sh
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:6779:127.0.0.1:6779 YOUR_HOST
   ```

3. Keep the tunnel open and visit [Build Point](http://127.0.0.1:6779/mobile/) in the phone browser. Check that the tunnel leads to the computer that shared the thread. Paste the full guest link, a guest token or your one-time owner code into the form. Keep these credentials out of browser addresses, command arguments and screenshots.
4. Use **Sign out** when finished and close the SSH tunnel. Stop mobile access on the desktop, or press Ctrl+C if you started the server from a terminal.

The mobile service listens only on IPv4 loopback. Both addresses and both port numbers must match the example. HTTP is local to each endpoint and SSH protects the traffic between the two devices. Use only trusted devices and local services. Keep the port private and avoid public proxies, LAN listeners, gateway forwarding and router port mappings.

SSH account permissions and thread permissions are separate. A normal shell login can provide broader access to the host. Only give a guest an SSH route you already trust them to use. A dedicated account restricted to this single local forward can keep the scope narrower.

## Pair your own phone

Choose the Claude and Codex accounts you want on the desktop. Open **Mobile control** and check the thread and both logins. Select **Copy owner code** and paste it on your own phone within two minutes. This code works once. Generating a new code ends any earlier owner session or unused code. The phone cannot change the paired thread, provider accounts or the project's write setting.

- Choose **Write a message** above the conversation to post a note or select agents. The editor stays open without refreshing. With no agents selected, **Send message** posts immediately. With agents selected, **Review request** opens a confirmation showing the text, providers and logins. Older browsers label both actions **Continue**. Only Codex can edit a writable project, and you must check the write permission on each confirmation.
- When the thread has a Codex or Claude answer and no active work, type directly below the conversation. Check the reply number and paired login beside the field. That login may differ from the one used for the answer. Each login has its own session. On a phone in portrait, **Review question** sits beside the sharing notice. The review opens without sending anything.
- **Updates paused** means the thread stays still while you type. **Follow up ↓** on the selected reply focuses the same field without losing your text. For a different answer, choose **Follow up** on that message, including under **Show older messages**. Check the selected reply before typing. A newer reply won’t change the recipient or replace your draft.
- Sending resumes live updates while tasks run. When the work finishes, the question field returns with the latest answer. Choose **Watch live** to keep watching while idle, or **Live · Pause** to type while work continues. Finish your draft before navigating away.
- For a short comparison, look just above the follow-up field. The compact phone view keeps the recent question and answers together, including the paired login. Scroll up for earlier turns, long replies or a shorter screen.
- When you review a follow-up, the selected reply stays beside the previous owner message or agent reply if it immediately precedes it on this page. You can scroll each independently. On a very short screen, scroll up to see the previous message. Both cards are there for reference. Neither is appended to your question.
- Choose **Review question** to check the exact text, reply number, provider and paired login. The linked answer keeps its formatting above your question. The question shows exactly what will be sent. Scroll within a long answer to see its end. Only your question goes to the provider. **Edit question** restores your draft beside the original answer and invalidates the review. **Discard question** returns to the thread. **Send read-only question** shares your question with the thread and runs the provider. The question stays read-only even in a writable project and on retry.
- **Write a message** opens the general composer. **Edit message** restores the text and selected agents from an owner review. Any permission to change files needs fresh approval. Guest requests and task cancellations cannot be rewritten.
- Under a guest message, choose **Review & assign**. Select agents and check the full original request. Approving schedules work on that message without adding a copy. A repeated approval for the same message, agent and login cannot restart a previous task.
- **Tasks** counts all queued and running tasks in this thread. The list shows up to 80 tasks, giving active work priority. If more are active, the page tells you how many are visible. More appear as tasks finish or you cancel them.
- Pause the live view to inspect a task. Choose **Review cancellation** and confirm to return to **Tasks**. A running provider may take a few seconds to stop. Existing filesystem changes remain. Check the workspace and retry failed or interrupted tasks from the desktop.

Owner sessions last 15 minutes. Reviews expire after two minutes. If you try to send or edit your own expired question while still paired, the editor restores the text and asks for a new review. It cannot reuse any earlier approval. One unsent review can be recovered per session. A new request replaces it. Guest approvals and cancellations always require starting again after expiry.

If the workspace becomes unavailable while you submit or review a message, choose **Reopen draft** before your pairing expires. The phone checks the original thread again before showing the draft. If sending to agents fails after review, check the message and confirm again. Retrying the same review keeps its delivery ID. Editing it starts a new request.

**Sign out** on the phone or **End owner access** on the desktop clears pending confirmations and draft recovery. Existing guest invitations continue to work. Pairing does not grant access to account management, other projects, other threads, sharing controls or a shell.

If the paired thread is archived, the phone offers **Sign out** or **Check again**. Restore the thread on the desktop and choose **Check again** to reopen it before the session expires. Reopen any pending review from the thread.

### Local command interface

With the server running, a local owner can request a code for an existing numeric thread ID. The account flags are optional. Omitting a flag uses that provider's default login. Handle the returned code privately.

```sh
build-point-mobile --pair 7 --claude-account reading --codex-account coding
build-point-mobile --unpair
```

The commands return a JSON line with `ok`, `error` and `token`. Only a successful pairing returns a nonempty code. The commands use a private Unix socket in the app profile and check the OS identity of the other process. Owner codes, sessions and unconfirmed actions stay in the running service's memory. Restarting the service clears them.

## Share an invitation

Create a named Viewer or Contributor invitation in the thread’s **Share** view. Choose **Copy link** and send it privately to the guest. The guest can paste the full link directly into the phone form. Revoke it in Build Point when access should end. Never share your phone’s owner code.

The form accepts `buildpoint://HOST/TOKEN` or the raw 64-character lowercase hexadecimal guest token. The host alias must start with an ASCII letter or digit and can contain letters, digits, periods, underscores and hyphens, up to 63 characters. A full link is at most 141 characters. The form allows 256 characters to accommodate surrounding whitespace. Extra path segments, user names, ports, query strings, fragments and owner codes inside links are rejected.

**Only the host reached through the open SSH tunnel checks the token.** The phone validates the alias format and discards it. It neither resolves the alias nor switches connections. SSH aliases can differ by device. Check the SSH destination and host key before entering a credential. If you connected to another host, close that tunnel and connect to the correct one first.

Messages read from oldest to newest. The conversation opens at the newest message on the page. Scroll up for earlier context. Common Markdown headings, lists, quotes, emphasis and code are formatted for reading. Long code lines scroll sideways. Links and images remain text. Large or densely formatted messages can fall back to plain text. Outgoing messages always appear as literal text during review.

The live feed and task list refresh every 12 seconds while idle. During active work they request a refresh every second for the first 12 seconds after a new message, then every four seconds. Actual timing depends on the browser and network. A guest sees an active task count for this thread only. The count disappears when the work ends. Task details and controls stay with the owner. **Pause** holds the page still. **Show older messages** opens the preceding page. **Resume live** returns to the latest messages. Editors and approval screens never refresh automatically.

A viewer can read only. A contributor can choose **Write a message** to open a separate composer that does not refresh while typing. Each message can contain up to 65,536 UTF-8 bytes. When the host allows it, the contributor can select Review, Navigator or both for a read-only local check. Leaving both unchecked sends just the message.

The host must have `build-point-worker` and `build-point-core` installed beside `build-point-mobile` for local agent replies. If a worker cannot start, the message and queued job remain saved. The host can start the worker from the app.

## Access and troubleshooting

- If SSH reports `administratively prohibited` when you load the health check, the host or account restricts forwarding. Standard SSH commands and thread invites can still work. Use a host and account that already allow the specified loopback forward. Keep the web service bound to loopback.

- The opaque, HTTP-only session cookie expires after 15 minutes. Signing out or stopping the server invalidates the session. A still-valid invitation can be used to sign in again. Every read and post checks the grant against the host database.
- After eight unsuccessful sign-ins in a minute, wait one minute before retrying. If a form is stale, return to the thread and reopen the composer.
- If the page does not open, check that the foreground process and SSH tunnel are running. Open [the health check](http://127.0.0.1:6779/health) in the phone browser. A working tunnel displays `ok` without accessing the profile.
- The default host profile is `~/.local/share/build-point-native`. For a custom profile, set `BUILD_POINT_HOME` to the same absolute directory used by the desktop app.

## Build and verify

From the native workspace, place the executable alongside its companion binaries.

```sh
blood build mobile.main --release -o build-point-mobile
blood test mobile --engine native --release --guard
blood lint mobile
```

The tests use disposable profiles and an ephemeral loopback socket. They do not require SSH credentials, an active provider login or a running desktop app.

To check an installed trio of binaries, stop any existing mobile process on port 6779 and run the following from the native workspace with Python 3.9 or later.

```sh
python3 -I -B mobile/tests/smoke.py /absolute/path/to/bin
```

The test starts and stops disposable loopback servers. It checks full and malformed desktop links, raw guest tokens, local agent replies, guest activity counts, one-time owner pairing, exact approvals, account selection, queued and running cancellation, cross-thread rejection, replay, sign-out and revocation. For owner dispatch it uses a private copy of the core and mobile binaries and simulates a worker through the core lease API. No external provider is launched. Python is only used by tests.

For an optional phone interaction check, run the following with Chromium installed and port 6779 free.

```sh
python3 -I -B mobile/tests/conversation.py /absolute/path/to/bin
```

This check uses a temporary Chromium profile, a private copy of the core and mobile binaries, and synthetic provider replies. It checks the first tap, keyboard focus, rotation, edited questions and read-only delivery. Add `--direct-only` to run just the in-conversation question test. It introduces a different provider’s reply mid-draft, verifies the paired login, then waits for the new answer to appear automatically. Add `--screenshots /path/to/empty-directory` to keep screenshots of the synthetic thread.
