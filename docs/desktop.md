# Build the development desktop

For the installed application, follow [Install Build Point](install.md). Development and packaged copies have different profiles and defaults. Quit one before using the other on the same port.

Build Point uses the shared-session desktop from [the pinned source](https://github.com/kapilnchauhan77/orca/tree/aebefc7b95df37c9c22fa4e3618775224de6b0dc). The overlay embeds your local WebAssembly build in the host’s room database module. Both the direct SQLite store and the worker-backed room reader call the same decoder. Guests can use an ordinary browser.

## Check the integration without launching Electron

Use Node 24.16 or newer in the Node 24 line for the desktop. From the Build Point checkout, run `npm ci --ignore-scripts` and build the room module as described in the [README](../README.md). With `dist/room.wasm` present, run

```sh
node desktop/stage.mjs ../build-point-desktop
node desktop/smoke.mjs ../build-point-desktop
```

The destination must be a **new directory** outside the source checkout. Its parent must exist. Staging fetches one pinned Git commit and creates a detached copy without a push remote. It never patches an installed app. If you already have that commit locally, you can avoid the network by supplying its checkout as a second argument.

```sh
node desktop/stage.mjs ../build-point-desktop ../orca
```

The smoke command bundles the staged TypeScript store in memory and uses a temporary SQLite database populated with invented messages. It writes with the original decoder, reopens with Blood, restores a guest and pending work, finishes an operation and reopens in the original mode. It checks thread filtering, worker assignments, rejected rows, object isolation and same-sequence edits. Counters observe actual Wasm calls, so silent fallback on every row will fail the check. The command also checks launch settings with a synthetic environment. No Electron, live profiles, models, sockets or desktop packages are needed for this check.

## Check prompt editing, phone navigation and group refresh

After staging with `--production` and installing the pinned desktop dependencies, run these checks from the Build Point checkout. Replace the path with your stage.

```sh
export ORCA_BACKGROUND_LAUNCH=1
stage=../build-point-desktop
node desktop/quote-selection/verify.mjs "$stage" --staged
node desktop/mobile-selection/verify.mjs "$stage"
node desktop/paired-chat/verify.mjs "$stage" "$PWD" --staged
node desktop/chat-find/verify.mjs "$stage" "$PWD" --staged
node desktop/browser-focus/verify.mjs "$stage" "$PWD" --staged
node desktop/dock/verify-renderer.mjs "$stage"
node desktop/dock/verify-viewport.mjs "$stage"
node desktop/room-delivery/room-delivery.performance.test.mjs staged "$stage"
```

The first four checks exercise selected text, the current chat label, touch input and Find with synthetic conversations. The browser check types into a new address field while the page loads. It verifies that late page events preserve the text and caret, and that the address shortcut still selects the whole URL. The shared panel check covers streaming, agent selection and changes in guest permissions. The viewport check covers following new replies and pausing to read or copy text. The last check uses controlled clocks and delayed reads to verify that updates still arrive during a burst, the sidebar limits its own refreshes and typing in a guest draft can reuse unchanged posts. These checks measure work and scheduling. For end-to-end latency, test a visible host and guest on the target machines.

## Open a chat in a paired browser

In the desktop’s paired web client, open **New tab** in a workspace. When the provider name starts a terminal and the host supports both options, use **Chat** next to the provider to open an empty chat. This leaves the default action alone. For a specific account, model or initial message, open the provider’s configuration menu. Verify the provider and destination before sending. Each browser keeps its own unsent drafts.

## Check the one-time importer

The production stage also includes [Import from Orca](import.md). After installing its locked dependencies, run `node desktop/orca-import/verify.mjs /path/to/production/source` from this checkout. Use synthetic data for desktop UI checks. Never publish a real profile, transcript or preview.

## Launch the development app

Follow the [desktop build prerequisites](https://github.com/kapilnchauhan77/orca/blob/aebefc7b95df37c9c22fa4e3618775224de6b0dc/.github/CONTRIBUTING.md#local-setup). The pinned checkout uses pnpm 12.18.0 and Bun 1.5.0. Native builds require Python 3, a C++ toolchain and your platform’s Electron prerequisites. The browser client build lets guests open a shared room.

```sh
cd ../build-point-desktop
pnpm install --frozen-lockfile
pnpm -C mobile install --frozen-lockfile
pnpm run build:web
BUILD_POINT_BLOOD=1 pnpm dev
```

Use only one mode at a time. Quit the app between launches. The inline environment syntax above works in Bash and Zsh. In PowerShell, set `$env:BUILD_POINT_BLOOD = "1"` before `pnpm dev` and clear it with `Remove-Item Env:BUILD_POINT_BLOOD` afterward.

| Launch command | What the host uses |
| --- | --- |
| `pnpm dev` | Original TypeScript decoder by default |
| `BUILD_POINT_BLOOD=1 pnpm dev` | Blood validation and guest restoration plan, with TypeScript fallback |
| `BUILD_POINT_BLOOD=1 BUILD_POINT_REUSE=1 pnpm dev` | Same path with reuse for unchanged records |

**Reuse retains message text in memory.** Each decoder keeps up to 128 entries, each containing a sequence and the exact stored record of at most 32,768 JavaScript code units. On the second identical read the entry can also keep a private decoded template. Later reads copy that template so changing one result cannot change another. Closing a room does not clear those entries. The decoder clears all entries 60 seconds after the first eligible record is retained, or earlier on explicit clearing, replacement or process exit. Repeated reads do not extend the deadline. Leave reuse off for sensitive rooms. Each read creates fresh message objects and fetches worker links separately. Access checks and attachment filtering remain in the host.

## Check one shared room by hand

1. In a disposable project, create local bots under **Bots**, then start a group chat with them.
2. Click **Share** beside the group title. Give the guest a name. Choose **Contributor** to post and direct agents. The default **Viewer** role can only read. Leave the suggested local address and select **Create link**.
3. Open that private link in a second browser on the host. Post a note, then select a bot and send a request. Confirm that the same guest, thread and reply appear on both sides.
4. Quit the host and run `pnpm dev` with both flags unset. Confirm the conversation survived, then revoke the link in **Share**.

A contributor can direct agents with access to the host’s files, tools and accounts. Test with your own guest identity first. Keep the complete invitation URL private. A loopback link works on the host. A second computer needs a trusted tunnel or HTTPS proxy.

## Isolation and limits

- The supported launcher is `pnpm dev` without arguments. It discards inherited edition-specific paths and seeding flags. It preserves `ORCA_BACKGROUND_LAUNCH=1` for hidden automation. The app uses `build-point-dev` under the platform’s app data directory and requests pairing port 16774, initially on loopback.
- The overlay sets a separate application name, native app identifier and macOS development bundle identity. Some upstream labels and internal protocol names remain. All Build Point development copies on one account share this profile.
- The base development overlay disables profile import. The production overlay adds the separate, one-time Orca importer described above. Both disable global CLI installation, automatic startup reconciliation of managed hooks, the upstream updater and the packaging commands. Both keep workspace CLI wrappers. **Profile separation does not sandbox agent homes.** Tools you run can use your existing shell credentials, agent config, repositories and network access. Use an isolated OS account or a disposable VM for untrusted work.
- The WebAssembly payload is embedded at staging time. Rebuild Blood and stage a fresh directory to pick up changes. The overlay uses the existing database format. To disable the experiment, restart with `BUILD_POINT_BLOOD` unset. Unsupported rows and module failures use the original decoder.
- This is an experimental source build. The SQLite check covers the host database boundary. It cannot establish GUI responsiveness, network performance or cross-machine behavior.
