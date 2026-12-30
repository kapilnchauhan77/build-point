# Earlier room decoder and paired desktop checks

For the current desktop, see the [collaboration guide and release checks](collaboration.md). These earlier measurements cover the revisions specified below.

These results cover the [Build Point desktop integration](https://github.com/kapilnchauhan77/build-point/commit/05165a3348cf18639e83a8528ab0ed598dabfe85) on 28 December 2026. The reference is [the shared sessions branch at 374d6ec2](https://github.com/kapilnchauhan77/orca/tree/374d6ec20f99d31fa998c1b15df45f8460bf9ad4). All examples and repositories used synthetic data. See the [separate performance report](results/README.md) for the timing distributions.

## One room on two machines

The owner ran the staged Electron desktop on Linux with both `BUILD_POINT_BLOOD=1` and `BUILD_POINT_REUSE=1`. A second identity joined from Chrome on an Apple Silicon Mac through an authenticated SSH connection. Both clients used disposable profiles. Two scripted agents worked in the same synthetic Git checkout. No model service, production room or user project was involved.

| Action | Observation |
| --- | --- |
| The guest directed two agents and the owner sent another request | Both people saw the shared thread. The room contained three posts and five replies. |
| The agents worked in the same checkout | The test verified separate Scout and Forge output files alongside the input. |
| The Linux host shut down and restarted | The Mac retained the conversation while disconnected. The same browser tab reconnected. |
| The guest addressed the agents again | Two initial thread IDs matched the two resumed threads. All five scripted operations finished on the expected agent. |
| The owner revoked access | The guest view removed its history, input and stored session key. |

Instrumentation observed two WebAssembly module loads across the restart and sampled at least eight ordinary decisions and 22 guest restorations. It observed no fallback in this small scenario. The full stress suite deliberately exercises fallback.

This was one live desktop-to-browser run. It covered an Apple Silicon guest and a Linux host. A packaged macOS owner, sustained network loss, high participant counts, real model latency and every available provider remain outside that run. The test used a private device harness. The [manual walkthrough](desktop.md#check-one-shared-room-by-hand) covers the same user actions with your own test identities.

## Automated checks

Use the [build and comparison instructions](../README.md) to reproduce the first four checks. The [CI workflow](../.github/workflows/checks.yml) runs clean builds, the stress comparison, a short replay and the staged database check on Ubuntu.

| Check | Observed result |
| --- | --- |
| Blood VM and optimized native tests | Five tests passed in each engine on Linux. The native suite also passed on Apple Silicon. |
| Native CLI and WebAssembly | 27 small fixtures matched the pinned oracle byte for byte on both native builds. Tests also cover short output buffers, invalid UTF-8, oversize input and repeated allocations. |
| `BP_PARITY_STRESS=1 npm run test:parity` | 33,260 comparisons passed on each machine. Blood preserved 13,600 authors and restored 6,637 guest authors. The host handled 13,023 rows, including 12,144 errors reproduced from the reference. |
| Staged SQLite smoke | Write, close, reopen, guest reconstruction, worker links, same-sequence edits, cache isolation and rollback to the original decoder passed. |
| Staged app builds | Electron main, preload, renderer, browser guest and the Node typecheck passed on Linux. |
| [Original room-sharing suite](https://github.com/kapilnchauhan77/orca/blob/374d6ec20f99d31fa998c1b15df45f8460bf9ad4/src/main/bots/groups/bot-group-sharing.test.ts) | Ten tests passed with both options enabled, including crash recovery, duplicate resume prevention, role and thread filtering, stale requests, revocation, expiry and roster changes. |

The stress suite includes truncated JSON, edits and unsupported metadata. Its proportion of delegated rows does not estimate the frequency of fallback in everyday use. It compares the complete object or error, including distinctions between absent, undefined and null values.

## Independent CLI verification

After compiling the WebAssembly module and generating the reference, run `bash tools/verify-blood.sh --mutate` with [Blood Anything 0.5.0](https://github.com/agnogad/blood-anything/releases/tag/v0.5.0) on PATH.

- Fresh recordings, direct replay, shadow replay and the verifier gate passed. Canary checks rejected every deliberately altered answer and exit code.
- With seed 42, **98 of 100** fuzz inputs matched the CLI directly. The other two misspelled optional keys. Blood returned `null` for both. TypeScript dropped the unknown fields and returned a valid message. The [adapter check](../test/check-fuzz.mjs) observed delegation on each row and required exact equality with the unmodified reference. Both inputs are now explicit [regression tests](../test/parity.mjs).
- All ten selected operator mutations were detected with the additional generated 1 MiB boundary input. This is a bounded sample of mutations in the entry file. The test script gives each mutation its own compiler store so an earlier build cannot mask a change.

The native command has a narrower contract than the app. A null result asks the host for the complete compatibility path. A stream over the envelope limit exits with status 1, covered separately in the [native integration test](../test/runtime.test.mjs).
