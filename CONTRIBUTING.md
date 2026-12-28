# Contributing to Build Point

Anyone can open an issue or send a pull request. A small improvement to a test, documentation, or example is welcome. For a new feature or a change to the public interface, a short proposal in [Issues](https://github.com/kapilnchauhan77/build-point/issues) helps other contributors give feedback early.

1. Fork the project and create a topic branch from `main`.
2. Reproduce the problem with a small synthetic example. Include the expected behavior, what happened, and your OS, architecture and tool versions.
3. Make one focused change. Add a regression test when behavior changes.
4. Run the relevant checks in the [README](README.md). Include the commands you ran and any checks you skipped in your pull request.
5. Send the pull request to `kapilnchauhan77/build-point:main`. Explain how the change affects people sharing a session.

## Room data

Shared sessions can contain private messages, code, file paths and credentials. Use invented users, repositories, attachments and text in tests and reports. Never upload live session databases, invitation URLs, environment files, access tokens or raw crash dumps. If you find a security problem, please report it privately to the maintainer.

## Reviewing a decoder change

- Show that owner, guest and agent attribution matches the pinned reference. Include older records and malformed inputs.
- Keep compatibility with records the fast path cannot interpret. Never silently drop a message.
- Keep access checks, attachment filtering, revocation and ordering in the app. A successful decode grants no permissions.
- Report performance using matching input, warm-up, run counts and machine details. Include slowdowns and fallback frequency.

## Reviewing a release change

Run `npm run test:release` on Linux with Python 3.9+ and `desktop-file-validate`. After building the module and installing test dependencies, run `node desktop/stage.mjs --production ../build-point-check` and `node desktop/smoke.mjs ../build-point-check`. Use a new destination. The checks use invented data and do not install or launch a desktop.

For changes to native packaging, run the [install and recovery checks](docs/install.md) on the affected platforms. Keep device aliases, usernames and signing material out of patches. Report what you ran on real devices separately from simulations.

Contributions are licensed under the [MIT License](LICENSE). Keep copyright notices for code you reuse and credit its source.
