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
