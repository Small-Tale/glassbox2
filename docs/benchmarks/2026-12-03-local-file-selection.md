# Local changed-file selection, 2026-12-03

On the synthetic local Git reviews in `GB2-2CXMBZ`, the median click-to-frame
time was 191–319 ms. The local `/api/v1/review/file` request accounted for
76–85% of that interval. The browser dispatched the request in under 1 ms
and inserted the new diff 7–10 ms after receiving the response.

## Browser baseline

The isolated Workbench used the Vite production bundle at `47506bf`, the
debug Rust host built from equivalent host sources at `bd3d805`, and Apple
Git 2.54.0 on arm64 macOS 27.2.1. Chromium ran at 1440 × 900 with the default
side-by-side view. The repositories contained synthetic tracked files. The
larger fixture added 128 one-line changes to the same four-file comparison.

For each fixture, open the working-tree comparison in five fresh hosts and
browsers. Alternate ten actual row clicks between the one-line TypeScript
change and the 100-line text change. The first visit to each file is grouped
separately from revisits. Register a capture-phase click listener before the
app starts. Match the file request using Resource Timing, then observe text
unique to the selected file in the diff DOM and record the next animation
frame. That frame approximates when the diff can be painted.

| Changed files | Visits | Samples | Click to dispatch, median | Request to first byte, median | Download, median | Response to diff DOM, median | Click to frame, median | Click to frame, p90 |
| ------------: | ------ | ------: | ------------------------: | ----------------------------: | ---------------: | ---------------------------: | ---------------------: | ------------------: |
|             4 | First  |      10 |                    0.4 ms |                        266 ms |           0.2 ms |                       6.9 ms |                 319 ms |              367 ms |
|             4 | Repeat |      40 |                    0.3 ms |                        263 ms |           0.2 ms |                       6.9 ms |                 315 ms |              365 ms |
|           132 | First  |      10 |                    0.4 ms |                        177 ms |           0.2 ms |                       9.5 ms |                 236 ms |              405 ms |
|           132 | Repeat |      40 |                    0.3 ms |                        139 ms |           0.2 ms |                       7.8 ms |                 191 ms |              324 ms |

The groups ran sequentially on one laptop and differed in background load.
Use the results to compare stages within a run. An interleaved run is needed
to establish how latency scales with the number of files.

## Local host breakdown

In a separate run of six selections per fixture, a temporary native shim on
the isolated host's `PATH` timed the real `/usr/bin/git` child processes.
Every sampled selection issued eight serial commands. Five rediscovered the
repository and built the review roster and full patch (`rev-parse` twice,
`diff`, `ls-files`, `symbolic-ref`). Three read and prepared the selected file
(`cat-file`, `diff`, `cat-file`). The traces contained command names and times.

| Changed files | Request to first byte, median | Time in Git calls, median |
| ------------: | ----------------------------: | ------------------------: |
|             4 |                        138 ms |                    115 ms |
|           132 |                        160 ms |                    136 ms |

`GB2-GPZFM8` tracks reducing Git work on selection while preserving checks
for stale file selections and freshly edited content. `GB2-FN6VPH` tracks
keeping the toolbar in place while the next file loads.

## After reducing Git work

`GB2-GPZFM8` uses Git's raw file list to validate the selected index and path.
The host skips generating the full patch, looks up the branch name only for
the file-list response, and reads just one side when counting displayed lines.
The selected-file response still comes from the current Git source and the
same content comparison path.

Both debug hosts served the same rebuilt Workbench. Each tracked fixture used
four fresh hosts per variant with ten selections each, alternating host
versions before, after, after, before to reduce run-order bias. A separate
sample added 20 untracked files to the four tracked changes and used one fresh
host and six selections per variant. All values are medians in milliseconds.

| Changed files           | Samples per host version | Request to first byte before | Request to first byte after | Click to frame before | Click to frame after |
| ----------------------- | -----------------------: | ---------------------------: | --------------------------: | --------------------: | -------------------: |
| 4 tracked               |                       40 |                          235 |                         146 |                   265 |                  173 |
| 132 tracked             |                       40 |                          294 |                         222 |                   318 |                  254 |
| 4 tracked, 20 untracked |                        6 |                          519 |                         143 |                   545 |                  182 |

The separate process traces showed eight Git commands on the old path and six
on the new path. One new sample overlapped a separate Git request and was
excluded from the command count. The remaining commands resolve the repository
and revision, list tracked and untracked changes, read the original content,
and generate the selected text patch. These debug-host measurements still
exceed a 100 ms median click-to-frame target. `GB2-SRCE0A` tracks a comparison
with an optimized host build and measurement of the remaining Git work.

## Debug and optimized host comparison

`GB2-SRCE0A` compared the debug and Cargo release builds of the same host
sources (`c93de9d`) using the same Workbench assets on arm64 macOS 27.2.1
with Apple Git 2.54.0. For each tracked fixture, four fresh hosts per build
served ten file selections each. The builds alternated in debug, release,
release, debug order. Click-to-frame measures the first animation-frame
callback after the selected file appears in the DOM. Each timing is in
milliseconds.

| Changed files | Host build | Samples | Request to first byte, median | Response to diff DOM, median | Click to frame, median | Click to frame, p90 |
| ------------- | ---------- | ------: | ----------------------------: | ---------------------------: | ---------------------: | ------------------: |
| 4 tracked     | Debug      |      40 |                          90.0 |                          5.7 |                  113.1 |               132.3 |
| 4 tracked     | Release    |      40 |                          88.9 |                          5.8 |                  110.2 |               122.1 |
| 132 tracked   | Debug      |      40 |                         100.2 |                          9.0 |                  127.3 |               146.0 |
| 132 tracked   | Release    |      40 |                          99.8 |                          9.1 |                  127.0 |               162.0 |

The near-equal paired medians indicate that optimizing the Rust host alone
does little for these fixtures. Both release medians exceed 100 ms. Compare
builds within this run since the earlier debug baseline ran under different
machine load.

Separate sequential loopback requests avoided concurrent Workbench activity.
Two fresh hosts per build and fixture served eight requests each, first with
ordinary Git and again with a temporary timing shim. Across 128 requests,
each fixture and file pair returned byte-identical bodies. The shim recorded elapsed time
from immediately before launching Git to its exit. The remainder includes
shim startup and logging, server work, HTTP handling, and scheduling. It is
an upper bound for time outside the measured Git subprocesses.

| Changed files | Host build | Plain HTTP, median | Traced HTTP, median | Git time per request, median | Remainder, median |
| ------------- | ---------- | -----------------: | ------------------: | ---------------------------: | ----------------: |
| 4 tracked     | Debug      |               92.0 |               103.0 |                         85.1 |              18.0 |
| 4 tracked     | Release    |               88.6 |               104.0 |                         87.5 |              16.3 |
| 132 tracked   | Debug      |               85.5 |               107.0 |                         89.1 |              18.1 |
| 132 tracked   | Release    |               87.5 |               105.5 |                         89.5 |              16.2 |

Every traced request made six Git calls in the same order. Git accounted
for about 84–85% of the traced release request median.

| Git operation                    | 4 tracked, release median | 132 tracked, release median |
| -------------------------------- | ------------------------: | --------------------------: |
| Resolve repository root          |                      13.6 |                        13.3 |
| Resolve HEAD                     |                      13.9 |                        13.8 |
| List tracked changes             |                      16.2 |                        19.4 |
| List untracked files             |                      14.8 |                        14.0 |
| Read original content            |                      14.6 |                        14.4 |
| Generate the selected text patch |                      13.9 |                        13.3 |

In a separate command-level probe, reading the root and HEAD in one
`rev-parse` invocation took 14.1 ms median, versus 28.7 ms for two invocations
(40 samples each). The probe exercised nested directories, an unborn root,
a detached HEAD, a path containing a newline, and bare and non-repository
paths. `GB2-HGV8Q6` tracks prototyping the combined lookup and measuring it
end to end before changing the host.

## Combined worktree root and HEAD lookup

`GB2-HGV8Q6` combines root and HEAD discovery for Working Tree, Staged, and
Paths reviews. It resolves HEAD on every request and still computes the
repository's empty tree when HEAD is unborn.

Both Cargo release hosts served the same rebuilt client on the same machine
as the earlier comparison. Four fresh hosts per variant served ten selections
each, alternating baseline, combined, combined, baseline. The measurements use
the same click, response, DOM, and animation-frame markers in Chromium.
All times are in milliseconds.

| Changed files | Root and HEAD lookup | Samples | Request to first byte, median | Response to diff DOM, median | Click to frame, median | Click to frame, p90 |
| ------------- | -------------------- | ------: | ----------------------------: | ---------------------------: | ---------------------: | ------------------: |
| 4 tracked     | Separate             |      40 |                          92.0 |                          5.9 |                  117.5 |               140.6 |
| 4 tracked     | Combined             |      40 |                          78.2 |                          5.9 |                  104.1 |               118.6 |
| 132 tracked   | Separate             |      40 |                          98.9 |                          9.2 |                  128.6 |               152.0 |
| 132 tracked   | Combined             |      40 |                          86.5 |                          9.0 |                  114.4 |               141.9 |

Median click-to-frame improved by 13.4 and 14.2 ms. Separate loopback
requests checked Git command counts and response parity. The traced selections
used five Git calls with the combined lookup and six with the baseline.
The file responses matched byte for byte across all 128 requests. The median
still exceeds the 100 ms target in both fixtures. `GB2-HSS5FP` tracks the
remaining latency.

## Overlapping the tracked and untracked file lists

`GB2-HSS5FP` overlaps the raw tracked diff with the untracked listing. The
host still emits the tracked entries first and validates a selection against
the resulting current list. It retains the existing Git patch command.

The matched optimized hosts used the same browser assets and four fresh
hosts per variant, with ten selections each. The third fixture adds 20
untracked files to the four tracked changes. Values are in milliseconds.

| Changed files           | File lists | Samples | Request to first byte, median | Click to frame, median | Click to frame, p90 |
| ----------------------- | ---------- | ------: | ----------------------------: | ---------------------: | ------------------: |
| 4 tracked               | Serial     |      40 |                          99.0 |                  124.8 |               150.1 |
| 4 tracked               | Overlapped |      40 |                          83.8 |                  105.6 |               136.9 |
| 132 tracked             | Serial     |      40 |                         108.7 |                  135.4 |               164.5 |
| 132 tracked             | Overlapped |      40 |                          95.8 |                  122.7 |               136.8 |
| 4 tracked, 20 untracked | Serial     |      40 |                         123.1 |                  146.7 |               168.8 |
| 4 tracked, 20 untracked | Overlapped |      40 |                          95.2 |                  120.8 |               146.5 |

The paired median gains were 19.2, 12.7, and 25.9 ms. The median remains
above 100 ms in these fixtures. Compare variants within each paired run
because the baseline shifts between runs on the same machine.

Separate loopback tracing confirmed 15.0–16.2 ms median overlap between
the Git listings. All 192 selected-file responses matched byte for byte.
`GB2-0ZWWQ4` follows up on the remaining Git blob and patch costs.

## Apple Git launcher and selected-file costs

`GB2-0ZWWQ4` ran the same optimized host and Chromium Workbench while changing
only the host's `PATH`. One path resolved to the system Apple Git launcher. The
other resolved directly to the binary returned by `xcrun --find git`. Both
reported Apple Git 2.54.0 (Apple Git-157). The four fresh hosts and 40 samples per
variant used the same alternating order as the earlier comparisons.

| Changed files           | Click to frame, launcher median | Click to frame, direct median | Launcher p90 | Direct p90 |
| ----------------------- | ------------------------------: | ----------------------------: | -----------: | ---------: |
| 4 tracked               |                         82.0 ms |                       55.8 ms |     102.4 ms |    75.7 ms |
| 132 tracked             |                         86.9 ms |                       62.6 ms |     103.6 ms |    77.0 ms |
| 4 tracked, 20 untracked |                         86.8 ms |                       57.8 ms |     101.8 ms |    65.8 ms |

Separate loopback tracing measured the elapsed time and child user plus system
CPU per command with `wait4`. Each tracked fixture produced 16 traced selections
per variant. The launcher added about 6–8 ms of wall time to each blob and patch
call, including about 5 ms of child CPU. The gap between measured wall time and
child CPU includes scheduling, I/O and instrumentation overhead.

| Changed files | Git operation  | Launcher wall / CPU median | Direct wall / CPU median |
| ------------- | -------------- | -------------------------: | -----------------------: |
| 4 tracked     | Original blob  |           13.15 / 10.44 ms |           7.20 / 5.73 ms |
| 4 tracked     | Selected patch |            12.86 / 9.94 ms |           6.50 / 5.11 ms |
| 132 tracked   | Original blob  |           13.95 / 10.92 ms |           7.29 / 5.92 ms |
| 132 tracked   | Selected patch |           14.05 / 10.39 ms |           6.23 / 5.12 ms |

All 128 sampled API responses matched. In a separate 40-sample command control,
`git --version` took 16.59 ms median with the launcher and 7.35 ms direct.
`xcrun --find git` took 9.47 ms median. The browser experiment used a prepared
`PATH` and excludes that lookup. `GB2-WQA9P2` tracks measuring one lookup per
review with the app's actual Git selection and fallback rules.

## Resolving Apple Git in the Workbench host

`GB2-WQA9P2` resolves the actual Git binary once per loaded review when the
macOS `PATH` selects the system launcher. The host keeps normal command lookup
for custom Git installations, relative `PATH` entries, and unavailable developer
tools. Each selection loads a fresh review and pays for discovery when applicable.

Both release builds served the same Kerf beta 146 Workbench. Each round used
four fresh hosts and 40 selections per variant per fixture. The second round
reversed the before/after ordering. All values are median click-to-frame times
in milliseconds and include the developer tool lookup on the changed host.

| Changed files           | Round 1 baseline | Round 1 resolved | Round 2 baseline | Round 2 resolved |
| ----------------------- | ---------------: | ---------------: | ---------------: | ---------------: |
| 4 tracked               |             89.8 |             69.5 |             83.2 |             61.7 |
| 132 tracked             |            176.6 |             86.7 |             99.1 |             73.8 |
| 4 tracked, 20 untracked |             86.2 |             67.5 |            194.7 |             84.7 |

One baseline fixture in each round was substantially slower than its counterpart
in the other round. The smaller of the two measured gains for each fixture was
20.3, 25.3, and 18.7 ms. Both rounds measured below 100 ms medians in all three
fixtures with the resolved tool. The results describe this Mac and these fixtures.
