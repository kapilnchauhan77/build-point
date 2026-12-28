# Replaying shared room history

This benchmark answers two questions. How long does it take to decode 41 database rows? How much does that affect the time required to produce and parse one guest page?

## Initial Linux measurement

The first run on 28 December 2026 used an Intel Core i5-8300H, Linux x64, Node 26.13.1, SQLite 3.54.1 and Blood 0.0.25. The command was `taskset -c 4,5 node tools/benchmark.mjs`. All three arms produced the same guest page versions over 13,248 timed requests. Neither candidate delegated any of its 181,056 timed rows to TypeScript.

| History | Blood decode | With reuse | Blood replay | With reuse |
| --- | ---: | ---: | ---: | ---: |
| Mixed, overlapping | 1.57× | 2.43× | 1.11× | 1.27× |
| Code, overlapping | 1.24× | 1.74× | 1.05× | 1.11× |
| Mixed, disjoint | 1.56× | 1.56× | 1.11× | 1.12× |
| Code, disjoint | 1.25× | 1.27× | 1.04× | 1.04× |

Each value compares the candidate with TypeScript on the same pages. This first run alternated arms once per round. The current harness switches every eight pages to reduce the effect of changing machine load. Reuse helped most when reading unchanged history. Timing varied on this shared machine. Blood alone won four of the six mixed overlapping replay rounds, and reuse won all six. Smaller differences on the disjoint pages deserve repeated measurements on the target machine.

## Run it

Start at the Build Point repository root. Build `dist/room.wasm` with the [build instructions](../README.md). The replay uses Node 22.13 or later, including its built-in SQLite module.

Use an existing clean [Kapil Code checkout at 374d6ec2](https://github.com/kapilnchauhan77/orca/tree/374d6ec20f99d31fa998c1b15df45f8460bf9ad4) or fetch a separate copy in the ignored work directory.

```sh
git init .work/orca
git -C .work/orca fetch --depth=1 https://github.com/kapilnchauhan77/orca.git 374d6ec20f99d31fa998c1b15df45f8460bf9ad4
git -C .work/orca checkout --detach FETCH_HEAD
```

Install the two pinned development dependencies. Replace `.work/orca` with your checkout path if needed.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node tools/reference.mjs .work/orca
node tools/benchmark.mjs --quick
node tools/benchmark.mjs
```

The [reference builder](../tools/reference.mjs) looks for esbuild 0.28.2 and Zod 4.6.7 together in Build Point, then `.work/reference`, then the application checkout. It reads 315 source files, checks their combined SHA-256 digest after normalizing line endings, and bundles the application functions under `.work/reference/`. Only the reference's `src` tree is needed. The builder leaves the application checkout unchanged.

The quick command runs the correctness checks with short timing samples. Use the full command on an otherwise idle machine before reporting performance. Save `.work/benchmark/results.json` before rerunning. It includes the runtime versions, CPU, module digest, per-round order and means, total time, medians, p95, fallback counts and paired speedups. Quick runs write `quick.json` separately.

## What is compared

| Arm | How it decodes each row |
| --- | --- |
| TypeScript | The pinned [production decoder](https://github.com/kapilnchauhan77/orca/blob/374d6ec20f99d31fa998c1b15df45f8460bf9ad4/src/main/runtime/orchestration/db/bot-groups/bot-group-messages-db.ts#L44) runs JSON.parse and Zod. |
| Blood | WebAssembly validates a record and selects the author handling. JavaScript materializes a fresh object. Unsupported records go through the pinned decoder. |
| Blood with reuse | The same adapter reuses a validation result when both the sequence and full stored string match. It still parses a fresh message and presents the guest page each time. |

The full Blood output function is checked separately against the original decoder before timing. Timings cover the adapter used by the app. They include the cost of crossing the WebAssembly boundary.

The [replay](../tools/benchmark.mjs) constructs a fresh in-memory SQLite database with the app's table, indexes, guest encoder and room query. All data is synthetic. Each page selects 41 rows and presents 40. Owner posts and guest posts alternate, two agents respond, and some replies remain pending or interrupted. The setup checks speaker attribution, ordering, attachment masking, thread selection, statuses, code fences and byte-identical guest responses. Every timed round compares page version checksums and parsed block counts between arms.

| Workload | Full pages per arm per round | Data |
| --- | ---: | --- |
| Mixed, overlapping | 400 | 192 rows with notes, short replies and occasional 17-line code blocks |
| Code, overlapping | 240 | The same history with 56-line blocks in completed replies |
| Mixed, disjoint | 48 | The mixed content pattern with fresh rows on every page |
| Code, disjoint | 48 | The code-heavy pattern with fresh rows on every page |

Overlapping reads rotate through 24 cursors across two threads. Disjoint reads use consecutive groups of 41 rows assigned to alternating threads. The harness verifies their first and last sequence numbers. Setup, warm-up and timed reads in the disjoint case always use different rows. This isolates the effect of rereading messages while keeping SQLite and the runtime warm.

## Reading the numbers

The full replay warms up each arm for 120 pages per workload. It measures six rounds in all six possible arm orders. Each arm processes the same eight pages before the benchmark advances to the next block. Reported speedup is the median of the six ratios of TypeScript mean time to candidate mean time. A result above 1× favors the candidate. Ratios can differ slightly from the ratio of the overall means.

- **Decode** measures just the 41 row decodes inside each page request.
- **Replay** includes request validation, SQLite, decoding, guest projection, version hashing, JSON transmission encoding and parsing, and splitting Markdown code fences.

This is a local CPU benchmark. It excludes network travel, Electron rendering and user or model think time. It cannot establish how quickly a real team finishes a coding task.
