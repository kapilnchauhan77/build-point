# Contributing to Build Point

Small, focused patches are welcome. Start a branch from `native-blood` and open a pull request against it. Include what changed, a small reproducible example, and what you checked on each platform. Use the [install guide](native/INSTALL.md) to set up the toolchain.

## Verify a change

From the repository root run

```sh
bash native/tools/build.sh --tests
bash native/tools/check.sh
```

Checks use isolated fixtures. They need Python 3 and a free loopback port 6779. No real provider, microphone or SSH login is needed. Check a UI change manually in a disposable profile. For example, in a second terminal run

```sh
scratch=$(mktemp -d)
mkdir -m 700 "$scratch/project"
BUILD_POINT_HOME="$scratch/profile" dist/native/build-point
```

Open the sample project. Create a thread, send a message, share it, revoke it, and check **Tasks**. Use a second window with the same disposable profile for local join testing. On macOS also check the bundled app, system menus and keyboard navigation. On Linux check the Wayland session and your display scaling.

For editor changes, also try a multi-line prompt with mixed scripts, a paste near the byte limit, undo, a thread switch and a restart. Check that a guest cannot see an unsent owner draft. Try selecting a few lines from a reply, a file and a diff. Add them to a draft, review the text, then undo. Test search and save while a second editor changes the same file. Keep the earlier edits intact.

## Project layout

The app is a single Blood workspace in `native/`. Start in `desktop/` for the interface, `wire/` for messages, `engine/` for SQLite and authorization, and `worker/` for execution. Optional helpers are separate executables. Keep the command-line interfaces small. Keep untrusted input out of shell fragments, filenames, logs and command arguments.

Test owner and guest flows for changes that affect permissions. Include failure, retry and cancellation paths when adding asynchronous operations. Preserve existing queues and provider identities across upgrades. Include migration tests for storage changes.

Use invented data in issues, screenshots, fixtures and performance reports. Remove credentials, invitation links, file paths, account names and private conversation content. Report sensitive security issues privately to a maintainer.

Contributions are welcome under the repository's [MIT license](LICENSE). Retain third-party license notices and describe new dependencies.
