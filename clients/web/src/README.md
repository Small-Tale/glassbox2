# Workbench source

[The developer guide](../../../docs/developer-guide.md) shows how to build and
trace a commit-range review. This directory owns the web Workbench shared by
the browser and the Tauri client. The [web package guide](../README.md) covers build and test commands.

- The [app entry guide](app/README.md) describes how [`app/main.tsx`](app/main.tsx) mounts the Workbench, connects its state and
  effects, and routes startup URLs to the review source.

## How the Workbench changes

![Startup and navigation update the review source. Selection drives the comparison pane and supplies revision anchors for discussion. Analysis follows the active source and refreshes the discussion when results arrive.](../../../docs/diagrams/workbench-state.svg)

The feature modules own their signals. In [`app/main.tsx`](app/main.tsx),
the `wire*` handlers connect actions to those state owners, `effect`
callbacks react to changes, and `mount` renders the current state.

- **Open or navigate.** [Review source](components/review/review-source.ts)
  accepts results from the latest open request. [Review history](components/review/review-history.ts)
  saves pending edits before restoring a file visit and its scroll position.
- **Select a file.** [Selected diff](components/diff/selected-diff.ts)
  cancels superseded requests. A new result collapses revealed context and
  returns Find to its first match while keeping the query.
- **Add or edit feedback.** [Discussion state](components/discussion/discussion-state.ts)
  keeps the draft and active thread. Line and region actions bind the draft
  to a path, side, and revision. Reopening a saved review refreshes the
  discussion through [saved-review state](components/discussion/saved-review-state.ts).
- **Run analysis.** [Analysis state](components/analysis/analysis-state.ts)
  tracks risk, narrative, and guidance separately. Changing the active source
  cancels in-flight work and clears job status. Complete or partial results
  refresh discussion threads.

The [Workbench shell](components/review/review-workbench.tsx) owns rail size,
collapse, and overlay state. Footer actions use their own
[handoff](components/handoff/README.md) and [settings](components/settings/README.md)
state. The [selected-file diagram](components/diff/README.md) shows the
request and rendering path in more detail.

## Find the feature you’re changing

The [component folder index](components/README.md) lists the local source guides.

| Area                                                            | Where to start                                                                                                                                                                                                                                                     | Tests                                                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Review opening and navigation](components/review/README.md)    | [`review-source.ts`](components/review/review-source.ts) owns source fields, the file list, and selection. Its loader selects the first changed file for range and unstaged launches. [`review-history.ts`](components/review/review-history.ts) owns file visits. | [Source state](../tests/review-source.test.mjs) and [history](../tests/review-history.test.mjs)                                                            |
| [Text and image comparison](components/diff/README.md)          | [`selected-diff.ts`](components/diff/selected-diff.ts) fetches the active file and cancels the previous fetch when selection changes. [`text-diff.tsx`](components/diff/text-diff.tsx) and [`media-diff.tsx`](components/diff/media-diff.tsx) render the result.   | [Text state](../tests/text-diff.test.mjs), [context expansion](../tests/context-expansion.test.mjs), and [media gestures](../tests/media-gesture.test.mjs) |
| [Discussion and saved reviews](components/discussion/README.md) | [`discussion-state.ts`](components/discussion/discussion-state.ts) routes edits and selections. [`saved-review-state.ts`](components/discussion/saved-review-state.ts) drives the saved-review dialog.                                                             | [Discussion](../tests/discussion.test.mjs) and [saved-review state](../tests/saved-review-state.test.mjs)                                                  |
| [Analysis and settings](components/analysis/README.md)          | [`analysis-state.ts`](components/analysis/analysis-state.ts) tracks job status and cancellation. [`analysis-settings-state.ts`](components/settings/analysis-settings-state.ts) handles provider and model preferences.                                            | [Analysis jobs](../tests/analysis-state.test.mjs) and [settings](../tests/analysis-settings.test.mjs)                                                      |
| [Sharing and export](components/handoff/README.md)              | [`handoff-state.ts`](components/handoff/handoff-state.ts) prepares the handoff. [`export-state.ts`](components/handoff/export-state.ts) drives delivery to Hot Sheet.                                                                                              | [Handoff](../tests/handoff.test.mjs) and [export](../tests/export-state.test.mjs)                                                                          |

The [UI conventions](../docs/ui-conventions.md) cover component ownership and
the [catalog](ux-demo/README.md). [`design-mock/`](design-mock/README.md) holds the design fixture.
The `features`, `platform`, and `shared` indexes currently have no runtime
feature implementation. The requirements for the live feature areas are in
[Git review](../../../docs/git-review.md),
[comparison content](../../../docs/comparison-content.md),
[feedback](../../../docs/feedback.md),
[analysis](../../../docs/ai-providers.md), and [settings](../../../docs/settings.md).

## Follow a developer task

**Find where a file becomes text or an image.** Trace the selected path from
`review-source.ts` into `selected-diff.ts`, then follow the request to
[`review_files::selected`](../../../crates/glassbox-server/src/review_files.rs).
The [comparison source guide](../../../crates/glassbox-comparison/src/README.md)
explains where its content variant is chosen. Check the selected file’s
content kind and revision before changing how the Workbench presents it.

**Trace a line comment into saved feedback.** Start with the line action in
`text-diff.tsx`, then follow the selection and edit wiring through `app/main.tsx`
to `discussion-state.ts`. The [feedback source guide](../../../crates/glassbox-feedback/src/README.md)
picks up at the server and follows the revision-bound anchor into the bundle.
Keep anchor validation on the server when changing the client editor.

Use the [built Workbench tests](../tests/browser/workbench.test.mjs) for both
paths. They build review data in isolated fixture repositories. From
`clients/web`, `npm run check` covers client lint, types, unit tests, catalog
checks and build. The [developer guide](../../../docs/developer-guide.md)
describes how to build the host and run a focused browser case.
