# Workbench diff components

This folder fetches and renders the selected file. The
[review source](../review/README.md) owns file selection and the
[server selected-file handler](../../../../../crates/glassbox-server/src/review_files.rs)
validates the selected index and path and supplies the content.

![Review source feeds the selected-file state. It fetches from the host and gives the Workbench the content and status used to choose TextDiff, MediaDiff, or a status view.](../../../../../docs/diagrams/workbench-diff.svg)

| Task                                            | Start here                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trace file selection into content               | [`selected-diff.ts`](selected-diff.ts) fetches the selected entry and cancels superseded work.                                                                                                                                                                                                                                                       |
| Change text alignment, syntax, or line controls | [`text-diff.tsx`](text-diff.tsx) renders split and inline rows. [`text-diff-model.ts`](text-diff-model.ts) aligns lines and tokenizes text. [`line-cursor.ts`](line-cursor.ts) turns line clicks and the keyboard cursor into comments.                                                                                                              |
| Change unchanged context or Find                | [`context-expansion.ts`](context-expansion.ts) owns reveal state. [`diff-find.ts`](diff-find.ts) searches visible blocks and steps through matches. [`diff-window.ts`](diff-window.ts) models a long diff's rendered rows and [`diff-window-wiring.ts`](diff-window-wiring.ts) keeps them on the viewport (GB2-STRFJ4).                              |
| Change image comparison                         | [`media-diff.tsx`](media-diff.tsx) presents images and [`media-diff-state.ts`](media-diff-state.ts) holds one view's state, so card loading can create it without the view (GB2-JP199Z). [`media-mode.ts`](media-mode.ts), [`media-gesture.ts`](media-gesture.ts), and [`media-region.ts`](media-region.ts) own mode, gestures, and region geometry. |
| Change compact controls                         | [`comparison-tools-menu.tsx`](comparison-tools-menu.tsx) renders the collapsed controls. [`toolbar-collapse.ts`](toolbar-collapse.ts) defines their threshold.                                                                                                                                                                                       |

For a Find change, start with `findMatches` and `lineRanges`. Keep matches
tied to the displayed Before or After line when context expands or the
layout changes. From `clients/web`, run
`node --test tests/diff-find.test.mjs tests/context-expansion.test.mjs`.
The [built Workbench browser tests](../../../tests/browser/workbench.test.mjs)
cover actual toolbar controls, wrapping, image gestures, and region comments.
See the [comparison requirements](../../../../../docs/comparison-content.md)
and the [diff catalog examples](../../ux-demo/demos/diff/README.md).
