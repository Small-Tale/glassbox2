# Long text diff rendering, 2026-12-09

A single long changed file blocks the main thread for several seconds, and the
cost grows linearly with the number of changed lines (`GB2-SS93CC`). Most of it
is building and inserting the diff DOM. Skipping layout for offscreen rows does
not help, so only rendering the rows near the viewport (virtualization) will.

## Setup

The isolated Workbench used the Vite production bundle and the debug Rust host
at `87d241f` on arm64 macOS 27.2.1. Chromium ran at 1440 × 900 with the default
side-by-side view. Each synthetic repository held a one-line file and a
TypeScript file whose every line changed (`const valueN = oldN;` to `newN`).
Each sample opened a fresh host and browser, selected the small file, then
clicked the long file's row. The time runs from the click to the animation
frame after the first changed line appears. Long tasks came from a
`PerformanceObserver`, and the heap from Chromium's `performance.memory`.

## Results

Three samples per size; the spread was within 3%.

| Changed lines | Click to frame | Long tasks | DOM elements | JS heap | Scroll to bottom, two frames |
| ------------: | -------------: | ---------: | -----------: | ------: | ---------------------------: |
|         2,000 |         0.71 s |     0.48 s |       68,570 |   42 MB |                        31 ms |
|        10,000 |         3.40 s |     2.46 s |      340,570 |  167 MB |                        87 ms |
|        20,000 |         6.70 s |     4.79 s |      680,570 |  304 MB |                       152 ms |

The diff adds about 34 elements per changed line in the side-by-side view.

## Where the time goes at 20,000 lines

Two samples per variant. The request ends at Resource Timing's `responseEnd`;
insertion ends when a `MutationObserver` first sees the first changed line.

| Variant                                     | Host request | Build and insert | Layout and paint |  Total |
| ------------------------------------------- | -----------: | ---------------: | ---------------: | -----: |
| Shipped                                     |       0.64 s |           3.89 s |           2.26 s | 6.79 s |
| Rows with `content-visibility: auto` (test) |       0.63 s |           2.05 s |           2.78 s | 5.46 s |

`content-visibility` keeps every element, so it saves part of the insertion but
lengthens layout. It is not a substitute for rendering fewer rows.

## Decision

Virtualize long diffs: render the rows near the viewport plus a margin, with
spacers for the rest. Keep Find, line comments, definitions, unchanged-line
expansion, wrapping, copy and scroll restoration working. Short diffs keep
rendering in full.

## After windowing

The browser test `GB2-SS93CC virtualizes a 20,000-line diff and keeps every row
reachable` opens the same shape of change (20,000 changed lines, side by side) and
logs its timing. Three runs each on the same machine:

| Engine   | Click to frame | Host response | Rendering after the response | Elements |
| -------- | -------------: | ------------: | ---------------------------: | -------: |
| Chromium |  1.06 – 1.47 s | 0.87 – 1.07 s |                0.16 – 0.42 s |    2,250 |
| WebKit   |  1.21 – 3.07 s | 0.86 – 2.57 s |                0.35 – 0.50 s |    2,250 |

The page's own work after the response drops from about 6.1 s to under 0.5 s, and the
diff holds 2,250 elements instead of 680,570. What remains is mostly the host's
diff, which varies with machine load; the test budgets only the rendering, at 1.5 s.
