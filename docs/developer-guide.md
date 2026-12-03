# Glassbox developer guide

Glassbox’s Rust host serves the Workbench and the review API on the same
loopback origin. The installed CLI can open a review in the browser. The
desktop client runs the same host in-process inside a Tauri window.

![The CLI opens the browser Workbench and Tauri opens the same Workbench in a native window. Both use the loopback host for comparison, storage, and adapters.](diagrams/glassbox-architecture.svg)

| If you’re changing…                                   | Start here                                                                                                                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Rust change and you’re looking for the owning crate | [Rust workspace guide](../crates/README.md)                                                                                                                            |
| Repository discovery, Git modes, or file comparison   | [Comparison source guide](../crates/glassbox-comparison/src/README.md)                                                                                                 |
| Shell invocation and Git difftool integration         | [CLI source guide](../crates/glassbox-cli/src/README.md)                                                                                                               |
| HTTP request handling or browser host startup         | [Server source guide](../crates/glassbox-server/src/README.md) and [server entry point](../crates/glassbox-server/src/main.rs)                                         |
| Workbench state, interactions, or rendering           | [Web source guide](../clients/web/src/README.md), [component folder index](../clients/web/src/components/README.md), and [web package guide](../clients/web/README.md) |
| Native window startup or external navigation          | [Tauri source guide](../clients/web/src-tauri/README.md)                                                                                                               |
| Feedback persistence or sharing                       | [Feedback source guide](../crates/glassbox-feedback/src/README.md)                                                                                                     |
| AI providers or diagram rendering                     | [AI provider source guide](../crates/glassbox-ai/src/README.md) and [adapter guide](../plugins/README.md)                                                              |

Look for a `README.md` in a source folder, or in the crate's `src/` folder when
starting from a Rust manifest. The [client index](../clients/README.md) and
[workspace scripts](../scripts/README.md) also have guides. Parent guides
cover fixture-only folders, placeholder modules, HTML entry points, and
assets. Tool metadata, generated output, and dependency directories are
outside the source guide inventory.

See the [local file-selection baseline](benchmarks/2026-12-03-local-file-selection.md)
for measured Workbench and Git host timings.

## Run a commit-range review

From the checkout root, install the web dependencies once, then rebuild and
install the CLI. Cargo’s `bin` directory must be on your `PATH`.

```sh
cd clients/web
npm ci
npm run dev:rebuild
cd ../..
glassbox-cli HEAD~1 HEAD
```

Run `npm run prod:rebuild` from `clients/web` for optimized binaries and web
assets. The last rebuild selects the installed CLI’s profile. See the
[host guide](hosting.md#local-rebuild-and-launch) for launch behavior and the
[Git review requirements](git-review.md) for what each comparison mode reads.
Running `glassbox-cli` with no arguments inside a checkout opens its unstaged
changes. Outside a checkout it opens the Workbench's source picker.

## Follow the review from source to screen

![Sequence showing the CLI launch, host reuse, and the Workbench's two requests for the file list and selected diff](diagrams/commit-range-review.svg)

1. [The CLI’s `local_review::open`](../crates/glassbox-cli/src/local_review.rs)
   resolves both arguments to commit IDs in the current repository and starts
   the server executable for the installed build. [The server’s `open_range`](../crates/glassbox-server/src/local_build.rs)
   starts or reuses that build’s loopback host, then opens the browser with the
   repository and two commit IDs in the `open=range` URL.
2. [The Workbench entry](../clients/web/src/app/main.tsx) passes the URL through
   [`parseRangeLink`](../clients/web/src/components/review/review-link.ts) and
   calls `openRange`. The review source state sends `POST /api/v1/review/files`
   with Git mode `range`. [The review handlers](../crates/glassbox-server/src/review_files.rs)
   call [the comparison crate’s `review_git`](../crates/glassbox-comparison/src/git.rs).
   Its range case compares the two resolved trees and returns the changed-file list.
3. `openRange` asks the shared source loader to select the first file when the
   list loads. The
   [selected diff effect](../clients/web/src/components/diff/selected-diff.ts)
   sends `POST /api/v1/review/file` with the source, file index, and path. The
   handler validates the index and path, then asks the
   [comparison crate](../crates/glassbox-comparison/src/content.rs) for the
   selected file’s content. The Workbench renders the returned text hunks or
   the corresponding media or binary state.

## Change the initial selection

Start in [`open` in `review-source.ts`](../clients/web/src/components/review/review-source.ts).
The loader discards superseded requests and assigns index `0` only when there
are changed files and the launch requests initial selection. Both `openRange`
and `openUnstaged` request it. An empty comparison leaves selection unset, so
the selected diff effect waits for a valid selection before fetching content.

| To verify…                                                             | Use this test                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Range state selects the first file and handles an empty range          | [Review source unit tests](../clients/web/tests/review-source.test.mjs)                                                                                                                                              |
| Simultaneous launches reuse a host and rebuilding retires the old host | [Server launch integration tests](../crates/glassbox-server/tests/launch.rs)                                                                                                                                         |
| The first diff shows the two committed values                          | [Built Workbench test `GB2-EVPW1F`](../clients/web/tests/browser/workbench.test.mjs). The two commits contain `1` and `2`, while the working tree contains `99`. The test expects both committed values in the diff. |

Build the host and web client, then run that browser regression from the
checkout root. The test supplies its own repository and host settings.

```sh
cargo build --locked -p glassbox-server
cd clients/web
npx playwright install chromium
npm run build
node --test --test-name-pattern=GB2-EVPW1F tests/browser/workbench.test.mjs
```

The [client flowchart](diagrams/README.md#client-flowchart) follows the Workbench
from startup through its review, comparison, and feedback features. The
[diagram index](diagrams/README.md) also links the focused diagrams.
