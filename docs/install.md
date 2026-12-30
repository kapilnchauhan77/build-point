# Install Build Point

Build Point 0.7 runs alongside Orca, Kapil Code and Build Point Native. Look for a **purple B with a gold dot**. The Linux launcher is `build-point`. On macOS, open **Build Point** in your home Applications folder.

The installer builds on x86-64 Linux. It can also install the same desktop payload on an Apple Silicon Mac over SSH. This is a local build for machines you control. The Mac signs its own copy with an ad hoc signature. A local signature does not provide Apple Developer ID verification or notarization. No system security settings need to change.

## Bring your work over

Use **Settings → General → Profile → Import from Orca** to preview local projects, conversations, provider choices and preferences. Each selection gets its own profile. [Review the import steps and exclusions](import.md) before switching.

## Try a shared session

1. Open a disposable project in **Build Point**. Start a local agent chat, send a short prompt and wait for the reply. Open a second thread in that project and give it a different message.
2. In the first thread, click the **Share** icon beside the title. You can also hover over a thread row or use **Rooms → Share Active Thread or Group**. Choose **Viewer** for read-only access or **Contributor** to let a trusted guest message the agent. Enter a distinct guest name, choose a duration and click **Create link**. Send or copy the link before closing. Build Point shows the secret once.
3. On this computer, use **Rooms → Join Shared Thread from Clipboard** or paste the link into a private browser window. For paired desktops on 0.7.5 or later, open Build Point on each machine. In **Share** on the host, choose **Send to Mac…** or **Send to Linux…** and confirm the destination. Choose **Join** in the other desktop’s prompt. You can also transfer the complete link privately, copy it and use the same menu command. The shortcut is **Ctrl+Alt+Shift+J** on Linux or **⌘⇧⌥J** on the Mac.
4. Check that the guest sees the first conversation and that the second stays private. With a contributor link, send a message and check for the reply in both windows. Keep the host running while sharing. Quit and reopen it to try reconnecting. To end access, open **Share** on the original thread and revoke the link.

The same control works on local direct bot chats. In **Bots**, a group or its individual discussion can also share several agents. Group guests can send a note or select agents to answer. A project chat goes directly to its original agent. Share a group when several agents should reply to one message.

**What guests can see.** Project links show recent human and assistant text and new replies. Long conversations have a history limit. System events, tool frames, attachments, and other threads are excluded. A message or response can still contain copied file contents or secrets. Review the conversation before sharing. Clearing the chat or changing the agent can invalidate the link.

Terminal conversations need a verified transcript on the computer running the agent. They are view-only. The link never sends input to a terminal pane. If an agent has no supported transcript, the dialog explains what is missing. Open remote chats on their host to share them. External connector conversations cannot be shared this way.

Guests see recent messages and replies. Some older imported messages are omitted when the provider stored private reasoning and the visible reply together. The owner keeps the original history. For OMP terminal sessions, Build Point verifies a single continuous chain of saved entries before each read. A fork, a missing parent, an incomplete history or a transcript beyond the 8 MiB or 4,096 entry check limit stops access. Start a fresh session to share a new branch. Review the conversation before sharing it. Normal prompts and replies can still contain confidential information.

**Treat an invitation as a credential.** A contributor can ask the host’s agents to use the host’s tools, files and accounts. A separate profile does not restrict an agent’s filesystem permissions. Use trusted participants. Revoking a link cannot retract copies a participant already made. Do not put links or room data in issues, logs or screenshots.

The default guest view opens inside your own workspace. The app keeps the invitation in its main process. The shared panel can read the selected room, post with a contributor grant and close the connection. Its **Files** and **Browser** controls follow the selected workspace. A remote project requires its own connection and access permissions. **Join in Separate Window from Clipboard** uses an in-memory browser session with the Electron sandbox enabled, no preload bridge and a restricted origin. The SSH peer is chosen at installation. An invitation cannot select a host or a command. Each paired guest runs the installed Build Point room client over a normal SSH login. The client accepts one invitation and sends only reads and posts to a private socket on the host. The app serves the guest interface from its own installation. SSH port forwarding is disabled for this connection. Keep the host application running for live collaboration. Previously stored conversations and provider sessions can resume after restart, subject to the provider’s support. If a task stops mid-turn, review the last tool actions on the host before using **Unfinished work → Resume [name]’s queue** or **Continue with [name]**. These controls appear on the host for eligible interrupted work.

See the [collaboration guide](collaboration.md) for what streams, how to edit a project together and how to check a link’s scope.

## Workspace panels

In 0.7.2, open **Skills** to browse installed skills and **Workspace Board** to see activity across workspaces. A new profile includes a Skills shortcut. Existing profiles keep their current shortcuts. Use **Customize** to change them. Search Settings for **Agent Dashboard** to enable its experimental window.

## Agent settings

New profiles from 0.7.2 use the provider’s permission settings and leave automatic folder trust off. Check **Settings → Agents** before you share. An existing profile can still have **Full access** selected. Check the active chat and provider configuration too. A contributor can ask an agent to run tools with the host’s permissions.

Built-in chats can run without terminal hooks. From 0.7.1, **Settings → Agents → Terminal agent integration → Set up** lets a local desktop user opt in. Read the confirmation before enabling it. After a full restart, Build Point can manage hooks in your agent accounts. Other terminals and apps can use the same provider configuration. Use separate provider profiles if you want independent settings.

To remove managed hooks, first turn off **Agent status hooks** while integration is active. **Stop managing** tells Build Point to stop making changes on subsequent launches. It leaves existing provider files in place. A room invitation cannot enable integration.

The desktop’s bundled skills use `build-point-*` installation names. Their discovery files use the session’s specified executable when present and the Build Point launcher below otherwise. This keeps the stock skill directories separate. The app does not need to install a global `orca` command.

## Build and install

On Linux, use Git, Node.js 24.16 or later in the Node 24 line, npm, Python 3.9+, Bash, curl, tar, unzip, taskset, GNU coreutils, Clang, LLD with `wasm-ld`, ripgrep, ImageMagick 7, `rsvg-convert`, `desktop-file-validate` and a desktop that can run sandboxed Electron. Use a user account. Allow several gigabytes for the source trees, dependency stores, build and previous release. The installer uses the pinned pnpm and Blood toolchains.

For a pair, confirm that Linux can log in to the Mac using a trusted SSH alias, key authentication and a non-interactive shell. This direction supports installing updates and joining a Mac-hosted room from Linux. Hosting on Linux requires the reverse SSH login as well. Keep host key checking enabled. Use two accounts you control. A guest invitation does not give someone SSH access, and a full SSH account has independent permissions beyond the room. The Mac needs Python 3 at `/usr/bin/python3`, Swift 6 and the macOS command line developer tools. The installer builds the computer-use and notification helpers with Build Point’s own app identifier and checks their local signatures. Choose which permissions to grant in macOS System Settings.

From a clean, reviewed checkout on Linux run either the Linux command or the pair command.

```sh
git clone https://github.com/kapilnchauhan77/build-point.git
cd build-point
python3 -IB desktop/release/install.py
```

For a pair, replace the two sample SSH aliases with the names you already use. The first names the Mac on Linux. The second names Linux on the Mac.

```sh
python3 -IB desktop/release/install.py --mac studio-mac --linux-peer studio-linux
```

The installer builds the current committed revision. It fetches a [pinned desktop base](https://github.com/kapilnchauhan77/orca/tree/aebefc7b95df37c9c22fa4e3618775224de6b0dc), applies the production changes in a fresh directory, checks both decoders against unmodified sources, typechecks the desktop and verifies the packaged application. Use `--source /path/to/checkout` to supply an existing clone containing that commit. Uncommitted changes in the desktop base are ignored.

Native assets come from [Electron 45.8.2](https://github.com/electron/electron/releases/tag/v45.8.2) and [Orca 1.4.327](https://github.com/stablyai/orca/releases/tag/v1.4.327). The installer verifies archive digests, the Mac donor’s signing identity, native package versions, and a real terminal round trip. It copies only the required native components and supporting resources. No existing app or login is required. The [platform pins](../desktop/release/native.py) and [dependency installer](../desktop/release/dependencies.sh) identify the expected archives. Optional `--archives DIRECTORY` accepts predownloaded files under those names. Their digests are still checked. On a slow SSH connection, put Mac archives directly in `~/Library/Caches/BuildPoint/archives/` on the Mac and omit those files from the Linux source directory. Linux can also use `~/.cache/build-point-installer/archives/` for its native inputs. The installer retains pnpm registry metadata in `~/.cache/build-point-installer/dependencies/` to speed up later builds. You can remove those caches between installs to reclaim space.

The release builds its SSH server from the same sources and mobile page as the desktop. A remote host gets separate Build Point state. On first use you may need to sign in again and download the pinned Node runtime for the selected host. Git working trees, shell configuration and provider home directories can still be shared outside the app.

A user-owned private directory on a larger drive can hold `~/.cache/build-point-installer`. The installer checks the target when this directory is a symlink. App activation and rollback stay on the volume containing `~/.local/opt/build-point`. After a rollback to 0.4.1, that older updater expects a real cache directory. You can still run the 0.7 installer from a clean checkout.

## Updates and recovery

Run these commands on Linux. Only the second command builds and installs a new version. It fetches and executes source from the public repository’s `main` branch, so review the target revision before updating. If you require a specific revision, check it out and run the source installer instead.

```sh
build-point-update --check
build-point-update
build-point-update --verify
```

Quit Build Point on both machines before installing. The installer refuses to replace an open desktop or an unrelated launcher. It checks both staged applications, switches each app locally and repeats native checks. The updater never imports another app’s profile or installs over the stock `orca` command. There is no unattended self-update. To change the paired machines, rerun the installer with both SSH aliases. It checks pairing settings even if the two computers already have the same revision.

After a successful upgrade, use `build-point-update --rollback` to swap back to the matching previous release on both machines. The first install has no previous release. Rollback affects application files only. Keep a separate backup of valuable profiles before upgrading, especially across database migrations. If a connection is lost, the installer attempts to restore both copies. If the host stays unreachable, retain the recovery directories it prints, reconnect, and compare versions with `--check` before retrying. There is no distributed atomic transaction across two computers.

| Item | Linux | macOS |
| --- | --- | --- |
| Application | `~/.local/opt/build-point/current` | `~/Applications/Build Point.app` |
| Command line | `~/.local/bin/build-point-cli` | `"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli"` |
| Default data | `~/.config/Build Point` or `$XDG_CONFIG_HOME/Build Point` | `~/Library/Application Support/Build Point` |
| Previous application | `~/.local/opt/build-point/previous` | `~/Library/Application Support/Build Point Installer/Previous.noindex/Build Point.app` |
| Dedicated loopback port | 6772 | 6773 |

The packaged app uses the Blood room decoder by default with TypeScript fallback. Reuse is off. To diagnose a decoding issue, quit the app and launch once on Linux with `BUILD_POINT_BLOOD=0 build-point`. The desktop binds its room service to loopback. If another app uses the dedicated port, local work can continue but sharing is unavailable. Free the port and restart Build Point. If Join fails, check that the guest computer can log in to the host with the configured SSH alias. After a Wi-Fi change, a saved IP address may be stale. If only the Linux-to-Mac login works, host the room on the Mac. Reopen Build Point on the host and run `build-point-update --verify` on Linux. Keep the room bound to loopback.

To remove Build Point, quit both copies and move the application and previous-application directories above to the trash. On Linux also remove the managed files `~/.local/bin/build-point`, `~/.local/bin/build-point-cli`, `~/.local/bin/build-point-update` and `~/.local/share/applications/build-point.desktop`. Keep the data directories for a later reinstall.
