# Deterministic demo capture

`HS2-5HS40W` adds the harness that produces Glassbox's demo stills and animations. A scene is plain data; running it
against the real built workbench yields PNG stills and self-contained SVGs through
[domotion-svg](https://github.com/brianwestphal/domotion), and the same scene run again yields the same bytes. The public
showcase (`HS2-WRKR5E`) and the version-comparison suite (`HS2-5TFS63`) share this one format.

## Run it

Install the locked web dependencies and their bundled Chromium, then build the host and client once.

```
npm --prefix clients/web ci
npm --prefix clients/web exec -- playwright install chromium
cargo build --locked -p glassbox-server
npm --prefix clients/web run build
npm --prefix clients/web run demo:capture -- --suite comparison --runs 3
```

| Option       | Meaning                                                                         |
| ------------ | ------------------------------------------------------------------------------- |
| `--suite`    | `public` (default) or `comparison`.                                             |
| `--scene`    | Run one scene by id.                                                            |
| `--runs`     | How many fresh runs to compare (default 3). Any difference fails the run.       |
| `--out`      | Output folder. The default `clients/web/demo-output/<suite>` is ignored by Git. |
| `--showcase` | Public suite only. Write one PNG per still and one animated SVG for the hero.   |

Each run starts its own host and uses Playwright's pinned Chromium with ANGLE's SwiftShader software driver
(`GB2-Q71QW4`). When runs disagree, the command exits nonzero and reports a unique directory under
`demo-output/demo-repeat-failures`. Each available differing PNG or SVG keeps its original bytes and a `run-N-`
prefix. Set `GLASSBOX_BROWSER_CAPTURES` to put `demo-repeat-failures` under that directory. Matching repeats write one
copy of each requested artifact. Version captures publish only after every selected scene matches (`GB2-CT3WNN`).

Set `GLASSBOX_BROWSER_CAPTURES` to retain failure evidence from the synthetic
Workbench. Source submit and Symbol Outline toolbar timeouts keep a screenshot
and accessibility snapshot in `demo-readiness-failures`. A source submit
timeout also records the button bounds, enabled state, and center hit target
when the button can still be located (`GB2-WN06DB`).

## Regenerate the README showcase

Run the following commands from the repository root. The showcase images in
`docs/demo-assets` are tracked. Use the same macOS Chromium environment for a
byte comparison with the checked-in images.

```sh
cargo build --locked -p glassbox-server
npm --prefix clients/web run build
npm --prefix clients/web run demo:capture -- --suite public --runs 3 --showcase --out ../../docs/demo-assets
```

The README embeds the Git review tour and stills for direct comparisons, images,
symbol navigation, inline comments, AI analysis and feedback sharing
(`HS2-WRKR5E`).

## Compare archived v2 captures

Build the host and web client before recording. Use the same machine and
Chromium environment to record both versions (`HS2-5TFS63`).

```sh
npm --prefix clients/web run demo:capture -- --suite comparison --version v2-first
npm --prefix clients/web run demo:capture -- --suite comparison --version v2-next
npm --prefix clients/web run demo:compare -- --baseline v2-first --current v2-next
npm --prefix clients/web run demo:coverage -- --check
```

Version archives are stored under `clients/web/demo-output/versions`. The
manifest records the source commit, dirty status, platform, architecture, scene
selection, and PNG and SVG digests. Capture refuses to replace an existing
version and publishes an archive only after all selected scenes agree across
the requested runs. Use `--scene` to record an explicitly limited sample.
Comparison checks the digest of every stored artifact and exits nonzero when
images changed, were added, or were removed. Accepting intentional changes
means selecting the approved version as the next baseline.

The first complete local baseline is `v2-first` (`HS2-5TFS63`). It was captured
on macOS arm64 from clean commit `ffe75670077f32a0f4f49a2bd9056276968be65a`.
All 162 scenes matched byte for byte across three runs. The verified manifest
lists 595 PNGs and 576 SVGs.

The comparison suite includes the public scenes, named Glassbox catalog
examples, and the real Workbench’s empty, loading, error, and overflow states
in wide, medium, and narrow viewports and both color schemes. A catalog scene
opens the built developer catalog’s focused preview and records each named
example as its own PNG and SVG pair. PNGs crop the full Chromium viewport
losslessly to the specimen. The component uses its production UI and
fixture data. Where a static component has no state of its own, a synthetic
catalog example shows the surrounding state and the report marks that evidence
as `context` (`GB2-KHTG30`).

`demo:coverage` lists the Glassbox catalog entries and user flows, names the
frame for each flow and the source for each catalog frame, and reports missing
profiles. Its `--check` mode fails while gaps remain. Flow scenes exercise
Workbench controls against isolated Git, feedback, and local provider fixtures
(`GB2-K4E9CS`).
SVG repeats require exact byte agreement (`GB2-Q71QW4`). PNG repeats must
decode to the same size and form, and may differ only by anti-aliasing drift:
at most 0.05% of pixels, each channel moving by at most 2 (`GB2-HFAR1V`,
`GB2-PZWSBY`). The compositor occasionally anti-aliases a few rounded edges
one step differently, and no browser flag removed it. A larger visual change
still fails.
The outline scene disables Chromium's threaded scrolling while capturing its
side selector (`GB2-DYX90W`). For its PNG, the runner verifies that both choices
fit and clips the selector's unused overflow so Chromium paints it without a
separate scroll layer (`GB2-QFGSSJ`).

## Requirements

- **Seeded fixtures.** Two fixture repositories (a changed `Fieldnotes` and a clean `Quiet`) are rebuilt at fixed paths
  (`/tmp/glassbox-demo` on macOS and Linux) with fixed contents and one author and commit time. Concurrent capture
  processes take turns using the fixtures through a process-owned loopback lock (GB2-7JSV48). The lock test uses a
  separate kernel-assigned port so it can run during a capture (GB2-GENWGQ). The host runs with its
  own settings, analysis cache and feedback folders with optional renderers switched off. An analysis scene opts in
  with `analysis: 'fixture'`. The runner compiles the local test provider once for its repeated captures, selects it
  for the scene and turns off installed-tool detection. The fixture cites a commit from the seeded repository (`GB2-K6ZB5B`).
- **Frozen environment.** The window is fixed (size, scheme, locale `en-US`, time zone UTC, device scale 1). The page's
  `Date`, `Math.random` and `crypto.randomUUID` are replaced before any page script runs, and animations, transitions and
  the caret are switched off.
- **Named sync points, no sleeps.** A frame advances only when the app shows a named ready state: `source-entry`,
  `review`, `diff`, `comment-saved`, `media`, `outline`, `share-menu`, `analysis-risk`, `analysis-narrative` or
  `analysis-note`.
  The analysis states wait for the ordered navigator or the cited note in the discussion inspector.
  Before reading a settled frame, the runner moves the pointer off the controls, waits for in-flight host requests,
  and lets Chromium paint with the loaded fonts. A deliberately held loading frame skips the host wait.
- **Opt-in states.** A Workbench frame with `state: 'loading' | 'empty' | 'error' | 'overflow'` captures that state on purpose. Loading holds the
  files request behind a promise, empty opens the clean repository, and error opens a repository that does not exist so
  the host's real error shows. Overflow opens a fixture with enough changed files to scroll the navigator. Any other
  Workbench frame waits for a named settled state.
- **One scene format.** Scenes live in `clients/web/demo-capture/scenes.mjs` and are checked by `validateScene`
  (`scene.mjs`). A scene names its suites, window, kind (`still` or `animation`) and frames; a still has one frame and an
  animation at least two. Steps include `open-comparison`, `select-file`, `comment` and `appearance`.
  Fixture scenes also support `order-files` for risk or narrative and `open-ai-note`.
- **Artifacts.** A still gives `<id>.png` and `<id>.svg`. An animation gives one `<id>-<frame>.png` per frame and one
  animated `<id>.svg` that crossfades between them. Catalog scenes give one `<id>-<state>.png` and
  `<id>-<state>.svg` per named specimen.
- **Flake check.** `--runs N` compares every artifact across fresh runs: SVGs byte for byte, PNGs within the
  anti-aliasing drift allowance above.

## Sample scenes

- `review-comment`, a still: a text diff with one comment.
- `review-analysis`, a still: risk-ordered files and an AI note citing the previous summary.
- `review-tour`, an animation: the changed files, the diff, a commented line, then the dark scheme.
- `direct-comparison`, `image-comparison`, `review-outline` and `review-handoff` capture those focused flows.

The browser tests compare three Chromium runs of each public scene and the compact error scene on every platform in the
browser job. Compare artifacts from the same machine because operating systems rasterize text differently.
For a divergent Outline capture, the retained `review-outline-layout.json` records selector and choice geometry,
computed overflow, and scroll offsets before each screenshot in run order. Compare it with the corresponding retained
`run-N-review-outline.png` files to distinguish pre-screenshot layout changes from changes visible only in the PNG.
For divergent image-comment PNGs, each `run-N-repeat-workbench-image-comment.png` comes from the same open page as
`run-N-workbench-image-comment.png`. Comparing each pair shows whether pixel drift can occur without reopening the page.

The macOS Review Outline capture also disables GPU rasterization
(`GB2-1XT7K2`). Two native CI runs produced the same pair of PNGs, with the
only differences at rounded sidebar edges behind the Outline. The repeat
test checks the Chromium rasterization status alongside the PNG and SVG
comparison and the Outline selector geometry.

## Tests

- `tests/demo-capture.test.mjs` covers the scene format, the suites, the repeat comparison with its PNG drift allowance and the no-sleep rule.
- `tests/browser/demo-capture.test.mjs` runs each sample scene three times and checks matching output, and runs one scene
  with a loading, an empty and an error frame to prove the opt-in states look different from a settled review.
  The internal image-feedback scenes also repeat three times and verify that the SVG carries its image bytes.
  A watchdog interruption closes the browser and waits for fixture cleanup before the next test starts. The four-frame
  review tour has its own deadline based on observed macOS CI timing (`GB2-ZKF2CD`).
  CI retains divergent PNG or SVG files in `demo-repeat-failures` inside its browser artifact (`GB2-Q71QW4`).
  If the Symbol Outline toolbar action times out, it also retains a viewport PNG and accessibility snapshot
  in `demo-readiness-failures` for diagnosis (`GB2-FREP7J`).
  The Review Analysis scene waits for the job started by the selected order to report its terminal result
  before checking the pressed order control and rendered file section (`GB2-KWETHD`).
