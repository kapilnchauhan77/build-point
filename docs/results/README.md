# Shared room performance on Linux and macOS

On 28 December 2026, the [desktop adapter](https://github.com/kapilnchauhan77/build-point/tree/05165a3348cf18639e83a8528ab0ed598dabfe85) replayed the same synthetic histories on [Linux x86-64](linux-x64.json) and an [Apple M4 Mac](macos-arm64.json). Both ran Node 26.13.1 with the same WebAssembly file. Each computer completed 23,552 timed page requests across four configurations, or 965,632 row decodes. All page versions and Markdown block counts agreed. The timed rows all fit the supported schema and none used fallback.

**Reuse accounted for most of the improvement on repeated pages.** On Linux, decoding an overlapping mixed page was 4.82× faster with Blood and reuse than with plain TypeScript. Giving TypeScript the same cache narrowed that to 1.08×. Replaying the whole page narrowed the matched comparison to 1.02×. No full replay reached 2×.

That development build kept both choices opt-in. The packaged 0.2 desktop uses Blood with fallback and leaves reuse off. Reuse retains private room content in memory, and readers moving through fresh pages see little benefit from it. On the Mac, Blood with reuse was slower than TypeScript with reuse on overlapping mixed pages. The Mac also showed high timing variability, including a 29.06 ms p95 for mixed page replays in the original app path. Rerun on your hardware before making a default decision.

## Relative speed on the first run

Each number is the median of eight paired round ratios. Above 1× is faster. The first three measurement columns compare each option with the unmodified TypeScript decoder. The last compares Blood with TypeScript when **both** use the same snapshot cache. See the [measurement method](../benchmark.md#reading-the-numbers).

### Decoding 41 rows

| Host | History | Blood | TypeScript + reuse | Blood + reuse | Blood vs TypeScript, both with reuse |
| --- | --- | ---: | ---: | ---: | ---: |
| Linux | Mixed, overlapping | 1.63× | 4.42× | 4.82× | 1.08× |
| Linux | Code, overlapping | 1.30× | 4.01× | 4.56× | 1.10× |
| Linux | Mixed, fresh | 1.66× | 1.01× | 1.57× | 1.65× |
| Linux | Code, fresh | 1.27× | 0.99× | 1.29× | 1.31× |
| Mac | Mixed, overlapping | 1.73× | 3.74× | 3.21× | 0.74× |
| Mac | Code, overlapping | 1.14× | 3.86× | 4.41× | 1.15× |
| Mac | Mixed, fresh | 1.43× | 0.95× | 1.40× | 1.50× |
| Mac | Code, fresh | 1.16× | 0.97× | 1.07× | 1.16× |

### Replaying the full guest page

| Host | History | Blood | TypeScript + reuse | Blood + reuse | Blood vs TypeScript, both with reuse |
| --- | --- | ---: | ---: | ---: | ---: |
| Linux | Mixed, overlapping | 1.18× | 1.43× | 1.45× | 1.02× |
| Linux | Code, overlapping | 1.05× | 1.19× | 1.20× | 1.01× |
| Linux | Mixed, fresh | 1.18× | 1.02× | 1.13× | 1.21× |
| Linux | Code, fresh | 1.01× | 0.99× | 1.06× | 1.06× |
| Mac | Mixed, overlapping | 1.26× | 1.39× | 1.30× | 0.87× |
| Mac | Code, overlapping | 1.00× | 1.12× | 1.17× | 1.04× |
| Mac | Mixed, fresh | 1.13× | 0.97× | 1.10× | 1.15× |
| Mac | Code, fresh | 1.02× | 1.01× | 0.98× | 1.04× |

## Guest page replay time

Each cell shows median / p95 in milliseconds for the measured CPU work. These timings exclude model inference, network latency and browser painting.

| Host | History | TypeScript | Blood | TypeScript + reuse | Blood + reuse |
| --- | --- | ---: | ---: | ---: | ---: |
| Linux | Mixed, overlapping | 1.31 / 2.40 | 1.11 / 2.05 | 0.92 / 1.71 | 0.90 / 1.70 |
| Linux | Code, overlapping | 4.30 / 5.97 | 4.18 / 5.74 | 3.62 / 5.05 | 3.66 / 5.03 |
| Linux | Mixed, fresh | 1.21 / 1.97 | 1.03 / 1.68 | 1.22 / 1.94 | 1.03 / 1.61 |
| Linux | Code, fresh | 3.13 / 4.21 | 3.01 / 4.20 | 3.11 / 4.18 | 2.93 / 3.94 |
| Mac | Mixed, overlapping | 1.86 / 29.06 | 1.48 / 23.92 | 1.27 / 17.46 | 1.26 / 23.14 |
| Mac | Code, overlapping | 3.53 / 6.98 | 3.36 / 7.36 | 2.91 / 6.81 | 2.91 / 6.06 |
| Mac | Mixed, fresh | 0.86 / 1.94 | 0.83 / 1.49 | 0.92 / 1.86 | 0.80 / 1.52 |
| Mac | Code, fresh | 3.52 / 7.59 | 3.44 / 6.82 | 3.46 / 7.56 | 3.40 / 6.63 |

## Repeat run

A fresh process repeated the same eight-round protocol on each machine. With both changes enabled, mixed overlapping page replay was 1.50× faster on [Linux](linux-x64-repeat.json) and 1.39× faster on [macOS](macos-arm64-repeat.json) than plain TypeScript. With caching on both sides, those ratios were 1.00× and 1.01×. The earlier Mac slowdown on cached mixed pages did not repeat. Treat that comparison as inconclusive.

The two runs on both machines covered 94,208 timed pages, or 3,862,528 row decodes. The following table shows the repeat. All tables above show the first run.

| Host | History | Decode with Blood | Decode with Blood + reuse | Replay with Blood | Replay with Blood + reuse | Replay with reuse on both |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Linux | Mixed, overlapping | 1.60× | 4.75× | 1.19× | 1.50× | 1.00× |
| Linux | Code, overlapping | 1.31× | 4.86× | 1.05× | 1.22× | 1.01× |
| Linux | Mixed, fresh | 1.59× | 1.59× | 1.18× | 1.17× | 1.17× |
| Linux | Code, fresh | 1.30× | 1.27× | 1.06× | 1.04× | 1.05× |
| Mac | Mixed, overlapping | 1.43× | 4.20× | 1.13× | 1.39× | 1.01× |
| Mac | Code, overlapping | 1.08× | 4.76× | 1.02× | 1.19× | 1.00× |
| Mac | Mixed, fresh | 1.45× | 1.41× | 1.15× | 1.14× | 1.14× |
| Mac | Code, fresh | 1.13× | 1.10× | 1.04× | 1.04× | 1.04× |

## Reproduce

Follow the [replay instructions](../benchmark.md#run-it). The linked JSON files include all per-round means, the reference revision, measured CPU model, tool versions, counts and WebAssembly SHA-256. The Linux process used two logical CPUs. These were development machines, and other work could affect the measured timings.
