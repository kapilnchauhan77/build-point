# Build Point

**The focal point for creative building.**

[![Desktop and room checks](https://github.com/kapilnchauhan77/build-point/actions/workflows/checks.yml/badge.svg)](https://github.com/kapilnchauhan77/build-point/actions/workflows/checks.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Build Point** is a collaborative development desktop for Linux and Apple Silicon Macs. It combines the [Orca 1.4.327 desktop](https://github.com/stablyai/orca/tree/v1.4.327) with shared project threads, multi-agent groups and resumable work. The editor, browser, terminal, Git tools, worktrees and agent controls run in the same workspace.

[Install or update](docs/install.md) · [Import from Orca](docs/import.md) · [Test a shared thread](docs/collaboration.md) · [Develop the desktop](docs/desktop.md) · [Contribute](CONTRIBUTING.md)

## Bring existing work over

Open **Settings → General → Profile → Import from Orca** for a one-time preview. Projects use their existing folders. Open **Imported chats** in the new profile to search saved replies or start a new draft. [See what transfers](docs/import.md).

## Work together

1. Open a project and start a chat with Claude, Codex or another configured agent. Use **Share** in the thread. Make a separate, expiring invitation for each person.
2. Give a **Viewer** read access. A **Contributor** can send requests to the host’s agent, including requests that use the host’s files or tools. Invite trusted collaborators only.
3. With both paired desktops open, click **Send to Mac…** or **Send to Linux…** and confirm. Choose **Join** on the other computer. For a manual transfer, copy the invitation privately and choose **Rooms → Join Shared Thread from Clipboard**. Open **Files** or **Browser** beside the conversation. Those controls follow the guest’s selected local or remote workspace. A thread invitation grants access to the conversation only.
4. In **Bots**, share a group discussion when several agents should reply to the same post. Revoke a person’s link from **Share** on the host.

Use **Build Point** for the full desktop. [Build Point Native](https://github.com/kapilnchauhan77/build-point/tree/native-blood) is a separate Blood application with its own profile and invitation format. You can keep both installed.

## How it fits together

The [desktop fork](https://github.com/kapilnchauhan77/orca/tree/aebefc7b95df37c9c22fa4e3618775224de6b0dc) carries the shared group and recovery APIs. This repository adds the thread controls, streaming guest panel, remote isolation, packaging and [Blood](https://github.com/anomalyco/blood) room-history decoder. The packaged desktop uses the WebAssembly decoder for group history with the original TypeScript decoder as a fallback. The standalone native decoder and the development opt-in remain available. [Measurements](docs/results/README.md) cover the decoder workloads specified in each report.

## Try the decoder

Use Node.js 22.13 or newer, Git, Bash, curl, tar, Clang and LLD with `wasm-ld`. The bootstrap script checks the SHA-256 of Blood 0.0.25 and installs it inside `.tools/`. It supports Linux x86-64, Linux ARM64 and Apple Silicon. Set `BLOOD_ARCHIVE` to use a downloaded archive. For Homebrew LLD, include `$(brew --prefix lld)/bin` in your PATH.

```sh
git clone https://github.com/kapilnchauhan77/build-point.git
cd build-point
npm run bootstrap
npm test
npm run demo
```

The core tests build both targets and replay the recorded fixtures. They need no app checkout or npm dependencies. The [demo](examples/guest-room.mjs) decodes a saved guest post with two agent turns. It uses a synthetic transcript and calls no model services.

```text
#7  Mira (guest)  Can we ship the release?
    Scout (success)  The migration checks pass.
    Forge (interruption)  No reply recorded.
```

You can also pass the native CLI a separate SQLite sequence number and a JSON record.

```sh
echo '[7,{"id":"m1","groupId":"r","author":{"kind":"owner"},"text":"Ready?","createdAt":0,"turns":[]}]' | blood/room/target/room
```

The result includes `"sequence":7`. An unsupported record returns `null`. For input larger than 1,048,704 bytes including the envelope, the CLI refuses the stream and exits with status 1. In the app, oversized rows go directly to the original TypeScript decoder.

## Check a development build

Build the module above, then run the [desktop smoke test](docs/desktop.md). It checks a guest post, a pending operation, a worker assignment and a database reopen using the app's actual SQLite store. The staging script downloads the pinned source into a new directory and leaves installed apps alone.

```sh
npm ci --ignore-scripts
node desktop/stage.mjs ../build-point-desktop
node desktop/smoke.mjs ../build-point-desktop
```

The [desktop guide](docs/desktop.md#launch-the-development-app) explains how to launch with `BUILD_POINT_BLOOD=1`, use **Share** and switch back to TypeScript. In development, both Blood and reuse are opt-in.

## Use the decoder

```js
import { readFileSync } from "node:fs";
import { createRoomDecoder } from "./runtime/room.mjs";

const wasm = readFileSync("./dist/room.wasm");
// Pass the app's existing decoder as the second argument.
const decode = createRoomDecoder(wasm, decodeBotGroupMessageRow);
const message = decode(row);
```

- Blood validates known fields, restores guest authors stored behind a compatibility bot, and keeps agent operations and their outcomes. The JavaScript adapter uses V8 to materialize fresh objects from a validated record.
- Unknown keys, unsupported metadata, malformed values, more than 32 turns and records over 1 MiB go to the app's original decoder. Missing optional fields stay distinct from explicit nulls. The wrapper also delegates after a module failure.
- The optional fourth argument `{ reuse: true }` retains up to 128 records of at most 32,768 UTF-16 code units each. Reuse checks the exact text and sequence. On the second identical read it keeps a private decoded snapshot. Each reader gets independent objects. A one-minute timer clears the batch, and reads do not renew it. Call `decode.clearPlans()` when switching contexts. Leave reuse off for sensitive rooms.
- Access checks, revocation, attachment masking, ordering, agent lifecycle and the database remain with the host app. A decoded row conveys no permissions.

## Compare with the app

For a clean checkout of the pinned shared-session source, run the following from the repository root. Use your existing checkout in the reference command if it matches the pinned revision.

```sh
npm ci --ignore-scripts
git init .work/orca
git -C .work/orca fetch --depth=1 https://github.com/kapilnchauhan77/orca.git aebefc7b95df37c9c22fa4e3618775224de6b0dc
git -C .work/orca checkout --detach FETCH_HEAD
node tools/reference.mjs .work/orca
npm run test:parity
BP_PARITY_STRESS=1 npm run test:parity
npm run benchmark -- --quick
```

Tests use synthetic records and an in-memory database. The reference builder verifies the source digest before writing a local bundle. The replay measures validation, SQLite reads, guest projection, wire serialization and message parsing. It excludes network latency, model generation and screen painting.

For an independent CLI check, put [Blood Anything 0.5.0](https://github.com/agnogad/blood-anything/releases/tag/v0.5.0) on your PATH and run `bash tools/verify-blood.sh --mutate` after building the reference. It captures fresh outputs, checks the committed cases byte for byte, tests deliberately changed answers and exit codes, and runs differential fuzzing in a disposable directory. [Verification notes](docs/verification.md#independent-cli-verification) explain two intentional fallback cases.

## Contribute

[Issues](https://github.com/kapilnchauhan77/build-point/issues) and pull requests are welcome. A useful first contribution is a synthetic message that exposes a difference between decoders. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). This project includes work derived from [Orca](https://github.com/stablyai/orca) by Lovecast Inc. The standalone Blood toolchain and development dependencies have their own licenses.
