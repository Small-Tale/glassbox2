# Workbench source

[The developer guide](../../../docs/developer-guide.md) shows how to build and
trace a commit-range review. This directory owns the web Workbench shared by
the browser and the Tauri client.

- [`app/main.tsx`](app/main.tsx) mounts the Workbench, connects its state and
  effects, and routes startup URLs to the review source.
- [`components/review/review-source.ts`](components/review/review-source.ts)
  owns source fields, the loaded file list, and selection. `openRange` chooses
  the initial file once the range opens.
- [`components/diff/selected-diff.ts`](components/diff/selected-diff.ts)
  fetches the active file and cancels the previous fetch when selection changes.
- [`ux-demo/`](ux-demo/) assembles the component catalog. Start with the
  [UI conventions](../docs/ui-conventions.md) before changing a component.

For startup selection changes, use the
[state tests](../tests/review-source.test.mjs) and the
[built-browser regression](../tests/browser/workbench.test.mjs).
