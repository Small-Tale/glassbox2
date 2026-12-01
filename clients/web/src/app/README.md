# Application entry and wiring

[`main.tsx`](main.tsx) mounts the Workbench, wires state and effects, and
routes launch URLs into a review. It connects the selected-file fetch,
discussion, analysis, navigator, and native or browser controls. Each
[feature folder](../components/README.md) owns its own state transitions.

[`settings.tsx`](settings.tsx) owns the Settings route and wires the four
settings categories to their existing state. The review stays mounted while
Settings is open, so browser Back returns to the selected file.

For a startup change, follow the [commit-range walkthrough](../../../../docs/developer-guide.md#follow-the-review-from-source-to-screen).
Check source changes while requests are in flight and keep cleanup with the
wiring that owns it. Verify with the [range state tests](../../tests/review-source.test.mjs)
and [built Workbench regression](../../tests/browser/workbench.test.mjs).
