# Replaying shared room history

This benchmark measures how long it takes to decode 41 database rows and to produce and parse a guest page. It compares TypeScript and Blood both with and without snapshot reuse, so you can distinguish the effect of switching languages from the effect of caching.

Read the [Linux and Mac results](results/README.md) for paired speedups, median and p95 times, and the raw per-round reports.

## Run it

Start at the Build Point repository root. Build `dist/room.wasm` with the [build instructions](../README.md). The replay uses Node 22.13 or later, including its built-in SQLite module.

Use an existing clean [Build Point desktop source at aebefc7b](https://github.com/kapilnchauhan77/orca/tree/aebefc7b95df37c9c22fa4e3618775224de6b0dc) or fetch a separate copy in the ignored work directory.

```sh
git init .work/orca
git -C .work/orca fetch --depth=1 https://github.com/kapilnchauhan77/orca.git aebefc7b95df37c9c22fa4e3618775224de6b0dc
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
| TypeScript | The pinned [production decoder](https://github.com/kapilnchauhan77/orca/blob/aebefc7b95df37c9c22fa4e3618775224de6b0dc/src/main/runtime/orchestration/db/bot-groups/bot-group-messages-db.ts#L44) runs JSON.parse and Zod. |
| Blood | WebAssembly validates a record and selects the author handling. JavaScript materializes a fresh object. Unsupported records go through the pinned decoder. |
| TypeScript with reuse | The production decoder uses the same snapshot helper as the Blood adapter, applied only to the known synthetic messages in this benchmark. |
| Blood with reuse | The Blood adapter enables its optional snapshot helper. Unsupported messages still go through the pinned decoder. |

Each arm with reuse has its own 128 slots. A first read remembers the sequence and full record string. A second identical read creates a private copy of the validated message. Each caller gets an independent result, including nested arrays and turns. The setup changes a guest's targets and a bot's name in a returned message to verify that the next reader still sees the original. All arms present the guest page again on every read.

The full Blood output function is checked separately against the original decoder before timing. Timings cover the adapter used by the app. They include the cost of crossing the WebAssembly boundary.

The [replay](../tools/benchmark.mjs) constructs a fresh in-memory SQLite database with the app's table, indexes, guest encoder and room query. All data is synthetic. Each page selects 41 rows and presents 40. Owner posts and guest posts alternate, two agents respond, and some replies remain pending or interrupted. The setup checks speaker attribution, ordering, attachment masking, thread selection, statuses, code fences and byte-identical guest responses. Each timed block compares page version checksums and parsed code block counts across all four arms.

| Workload | Full pages per arm per round | Data |
| --- | ---: | --- |
| Mixed, overlapping | 400 | 192 rows with notes, short replies and occasional 17-line code blocks |
| Code, overlapping | 240 | The same history with 56-line blocks in completed replies |
| Mixed, disjoint | 48 | The mixed content pattern with fresh rows on every page |
| Code, disjoint | 48 | The code-heavy pattern with fresh rows on every page |

Warm overlapping reads rotate through 24 cursors across two threads. Disjoint reads use consecutive groups of 41 rows assigned to alternating threads. The harness verifies their first and last sequence numbers. Setup, warm-up and timed reads in the disjoint case always use different rows. This isolates the effect of rereading messages while keeping SQLite and the runtime warm.

## Reading the numbers

The full replay warms up each arm for 120 pages per workload before running eight rounds. Each arm processes the same eight pages before the benchmark advances to the next block. In every four rounds, each arm runs once in every position and immediately follows each other arm once within a block. The quick command uses four rounds with 24 pages per arm per workload per round.

Speedups use the median of paired ratios of the two arms' mean times per round. Values above 1× favor the candidate. These can differ from ratios of overall means. Each phase in the JSON report contains total time, mean, median and p95 per arm, in milliseconds.

| Question | Baseline | Candidate | JSON value for the phase |
| --- | --- | --- | --- |
| What does Blood change without reuse? | TypeScript | Blood | `blood.pairedSpeedup` |
| What does Blood change with identical reuse? | TypeScript with reuse | Blood with reuse | `bloodReuse.matchedSpeedup` |
| How much does reuse help TypeScript? | TypeScript | TypeScript with reuse | `typescriptReuse.pairedSpeedup` |
| How much does reuse help Blood? | Blood | Blood with reuse | `bloodReuse.reuseSpeedup` |
| How much do both changes help together? | TypeScript | Blood with reuse | `bloodReuse.pairedSpeedup` |

- **Decode** measures just the 41 row decodes inside each page request.
- **Replay** includes request validation, SQLite, decoding, guest projection, version hashing, JSON transmission encoding and parsing, and splitting Markdown code fences.

This is a local CPU benchmark. It excludes network travel, Electron rendering and user or model think time. It cannot establish how quickly a real team finishes a coding task.
