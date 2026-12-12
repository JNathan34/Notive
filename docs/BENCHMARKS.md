# Performance observations

## Offline ZIP transfers on Windows

On 12 December 2026 the [browser exercise](../tests/manual/portability.mjs) loaded a synthetic folder tree in a production tab, disconnected the network, imported the ZIP, searched for the last note, edited it, reloaded offline, exported it and checked the files outside the app. A new browser profile then restored that export, found the edit, reloaded and exported again. The test uses fresh IndexedDB databases. The first series used a 12 MiB random attachment and the second used 36 MiB. Both included a zero-byte attachment, an empty Unicode folder, an excluded plugin directory, a canvas, frontmatter, links, tasks, mixed line endings and byte-order marks. The independent checks compare every expected file with Node SHA-256 and check the manifest and directory inventory.

| Browser on Windows 11 |  Notes | Version | Import and open | Verified export | Restore and open | Second export |
| --------------------- | -----: | ------- | --------------: | --------------: | ---------------: | ------------: |
| Chromium              |  1,000 | Earlier |         17.73 s |          9.40 s |          18.27 s |        9.19 s |
| Chromium              |  1,000 | Revised |          3.40 s |          3.37 s |           3.68 s |        3.19 s |
| WebKit                |  1,000 | Earlier |        163.58 s |        141.22 s |         171.05 s |      141.59 s |
| WebKit                |  1,000 | Revised |         20.03 s |          5.54 s |          21.05 s |        5.41 s |
| Chromium              | 10,000 | Earlier |        176.35 s |        127.92 s |         170.60 s |      125.95 s |
| Chromium              | 10,000 | Revised |         14.33 s |         20.77 s |          14.27 s |       20.48 s |

A separate run raised the random attachment to 36 MiB and kept all 10,000 notes. Both engines again verified every expected file in both exports. The slowest part on Windows WebKit was storing and opening the vault. Of the initial 181.39 seconds, 20.57 seconds elapsed before review and 160.48 seconds after storage confirmation. Searching for and opening the last note took 5.26 seconds on that first pass. Leave the app open until it finishes and retain the original archive.

| Browser on Windows 11 |  Notes | Attachment | Import and open | Verified export | Restore and open | Second export |
| --------------------- | -----: | ---------: | --------------: | --------------: | ---------------: | ------------: |
| Chromium              | 10,000 |     36 MiB |         17.52 s |         18.78 s |          15.91 s |       24.53 s |
| WebKit                | 10,000 |     36 MiB |        181.39 s |         59.89 s |         183.22 s |       46.98 s |

These are single observations during other local builds, with different random attachment bytes. They include Playwright interaction and download retrieval. They exclude fixture generation, browser startup, the edit, search, reload and independent verification. The earlier editor was built from `5d6da59`. Search and opening the last note took about 2.1 seconds in the revised Chromium run with 10,000 notes and the 12 MiB attachment, including UI work and initial indexing. The timed runs do not establish phone performance or maximum capacity.

Profiling in a separate WebKit session showed repeated Blob reads, sequential digest waits and two redundant lookups per imported entry. The [archive reader](../packages/storage/archive.ts) now retains one 256 KiB read-ahead window and checks small inputs in batches of up to 32, totalling at most 1 MiB. The ZIP parser and individual attachment reads can still allocate larger buffers. A [new vault](../packages/storage/db.ts) uses insert-only writes in a single transaction, so a key collision aborts the entire import. Existing vault edits retain their revision and conflict checks. [Tests](../tests/archive.test.ts) cover range reads, cancellation, CRC and hash failures, invalid UTF-8 and transaction rollback.

After the production build and local Playwright setup, repeat with the commands below. The optional final number sets the attachment size in MiB.

```sh
node tests/manual/portability.mjs 1000 both
node tests/manual/portability.mjs 10000 chromium
node tests/manual/portability.mjs 10000 both 36
```

## Windows with Node 26

On 12 December 2026, `npm run benchmark` ran on Windows 11 x64 with Node 26.15.0. Each row is one synthetic in-memory run. Times are milliseconds. Search percentiles use 15 indexed lookups with a distinct needle in each. Heap is the process sample after each run, rounded to MiB. It includes earlier allocations and garbage collection effects.

|  Notes | Build index | Search p50 | Search p95 | Graph layout | 1,000 pointer queries | Sync plan | Heap MiB |
| -----: | ----------: | ---------: | ---------: | -----------: | --------------------: | --------: | -------: |
|  1,000 |       142.0 |        0.5 |        4.1 |        356.5 |                   2.3 |      15.2 |       30 |
| 10,000 |       672.0 |        1.2 |        5.2 |         31.8 |                   9.8 |      78.6 |       98 |
| 50,000 |     2,519.5 |        1.6 |       19.3 |        194.6 |                  37.5 |     415.2 |      411 |

The Node path excludes IndexedDB, rendering and network transfer. It checks the fixture size, matches and link counts. The 50,000-note run shows the cost of a full rebuild. Test long notes and binary-heavy vaults separately before setting resource budgets. The larger graph uses a different layout strategy.

## Earlier browser run

On 12 December 2026 an isolated Chromium 156 session on Linux x86-64 ran the shared benchmark code against real IndexedDB. The browser reported 12 logical processors. A synthetic fixture creates 31 folders, a distinct heading per note, one of 37 tags, two links, a task and a short paragraph. It contains no large binaries. Each test verifies the note count, expected edge count, search hit and one planned local update. Databases were deleted after measurement.

## Storage, search, graph and planning

All times are milliseconds for a single run at each size. Search columns report the median and 95th percentile of 15 distinct indexed term queries. The first series includes warm-up. Use these observations for profiling, not a latency guarantee.

|  Notes | IndexedDB import | Reopen and read | Build index | Search p50 | Search p95 | Graph layout | First frame | 1,000 pointer queries | Sync plan |
| -----: | ---------------: | --------------: | ----------: | ---------: | ---------: | -----------: | ----------: | --------------------: | --------: |
|  1,000 |            142.9 |            10.8 |       180.0 |        0.1 |       17.3 |        208.4 |         9.0 |                   2.0 |      22.3 |
| 10,000 |          1,445.0 |           115.9 |       561.6 |        0.4 |        1.7 |         29.6 |        85.4 |                  12.1 |     157.2 |
| 50,000 |          8,381.6 |           684.1 |     2,970.3 |        2.0 |        6.7 |         87.3 |       298.3 |                  18.9 |   1,474.6 |

The first frame runs the same `paint` function as the application on a 1200 × 720 OffscreenCanvas at scale 1 and reads a pixel to flush pending work. WebGL was unavailable. Graphs under 3,000 nodes use a bounded force layout. Larger graphs group nodes into areas by category, which explains why the 10,000-node layout can be faster than 1,000 nodes. The sync column measures planning over a complete listing of unchanged revisions plus one dirty identity. It excludes account login, cloud response times, content transfer and hash verification. Planning for large manifests is now dispatched to a worker. The table measures the algorithm itself.

The Chromium process reported approximately 600 → 495, 505 → 588 and 578 → 712 MiB of used JavaScript heap across these three runs. The figures include a large in-memory compiler and harness. Garbage collection, separate workers, caching and browser accounting make these unsuitable as standalone application memory requirements. Per-app resident memory and physical mobile power usage still need measurement.

## Opening an existing vault

A separate test mounted a minified React application bundle, with each synthetic database already seeded and closed. It measured from executing the compiled bundle through the first CodeMirror content element and two animation frames. It excluded network fetch and script compilation. Search continued indexing in its worker. This used esbuild-wasm, not Vite output.

|  Notes | Editor visible (ms) | DOM elements when sampled | JS heap including test harness (MiB) |
| -----: | ------------------: | ------------------------: | -----------------------------------: |
|  1,000 |                 566 |                       976 |                                  533 |
| 10,000 |                 663 |                       980 |                                  572 |
| 50,000 |               1,383 |                       981 |                                  698 |

The virtualised file tree kept the element counts similar. Opening a vault still reads Markdown entries into memory. Very large vaults merit a persistent derived index and incremental initial loading.

## Refreshing after an edit

The browser database records up to 16 recent changes per vault alongside the writes. A short gap in notifications can be filled by fetching changed IDs. Structural changes and larger gaps reload that vault. The following separate runs compared a single-note refresh with a full read. Each used a new dedicated worker, real IndexedDB, one warm-up and five measured edits. The read order alternated. Both methods checked the saved revision. Each worker and database was removed afterward.

|  Notes | Median commit (ms) | Median full read (ms) | Median incremental refresh (ms) | Slowest incremental refresh (ms) |
| -----: | -----------------: | --------------------: | ------------------------------: | -------------------------------: |
|  1,000 |                2.5 |                   8.9 |                             0.4 |                              1.7 |
| 10,000 |                2.7 |                  86.0 |                             0.6 |                              6.3 |
| 50,000 |                9.5 |                 477.2 |                             6.0 |                             10.4 |

These observations measure IndexedDB work and an array copy. They exclude React rendering, keypress latency, search projection and network activity. An initial attempt to run all three sizes in the compiler's own test page ended with a browser restart during repeated 50,000-note full reads. That incomplete run is excluded. The restart cause is unknown. The result motivates separate memory profiling in a clean installed app, especially on phones. Repeat with `refreshBenchmark(count, 5)` in `packages/testing/benchmark.ts`.

## Incremental queries and the open note

A separate 50,000-note comparison ran a minified `Projector` inside a dedicated Chromium worker. One initial request indexed the fixtures. Each following pass saved one edit, queried its unique token and opened a different note with details enabled. The table reports the median and p95 of 15 passes after two warm-ups. It excludes main-thread debounce, browser storage, structured cloning and rendering. Index construction includes the first note summary. Each design had one run. Differences in startup time need more samples.

| Worker implementation                    | Initial build (ms) | Edit (p50 / p95 ms) | Query (p50 / p95 ms) | New focus (p50 / p95 ms) |
| ---------------------------------------- | -----------------: | ------------------: | -------------------: | -----------------------: |
| Full tag and relationship scans          |             2205.2 |           6.1 / 7.8 |            7.7 / 8.6 |              12.8 / 15.1 |
| Incremental membership and summary reuse |             2271.3 |           0.4 / 0.5 |            1.5 / 5.9 |                1.1 / 1.7 |

[Projection benchmark](../packages/testing/projection.ts) returns each pair as `[median, p95]`. The new index traverses shared destination and tag memberships for related notes, reuses normalized text for mentions and retains the summary while querying an unchanged note. Separately, the UI reuses the position map in each vault snapshot. It checks the last posted version against the bounded journal before sending changed records to the worker. A structural change or a gap triggers a full comparison. A new vault discards the previous index.

## Repeating the measurement

Run `npm run benchmark` with Node 26 for generation, index, search, layout, pointer lookup, planning and Node heap samples. Use `npm run benchmark -- 10000` for a specific size. The browser entry point is `benchmark(n, true)` from `packages/testing/benchmark.ts`. Run it in an isolated origin. It creates and removes a uniquely named synthetic database. Run this in the Vite development console after substituting the absolute project path.

```js
const { benchmark } = await import('/@fs/REPLACE_WITH_REPOSITORY_PATH/packages/testing/benchmark.ts')
for (const size of [1000, 10000, 50000]) {
  console.table(await benchmark(size, true))
}
```

Remaining work includes repeated p95 runs across cold browsers, imported YAML-heavy vaults, large attachments, hardware-accelerated rendering and networked two-device tests on real storage services.
