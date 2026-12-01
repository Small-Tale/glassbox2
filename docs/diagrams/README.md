# Developer diagrams

The Graphviz sources and rendered SVGs are checked in together so the guides
render directly in a checkout.

| Diagram                              | Source                           | Used in                                                                                       |
| ------------------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------- |
| Glassbox architecture                | [DOT](glassbox-architecture.dot) | [Developer guide](../developer-guide.md)                                                      |
| Complete client flow                 | [DOT](client-flow.dot)           | [Client flowchart](#client-flowchart)                                                         |
| Commit-range sequence                | [DOT](commit-range-review.dot)   | [Source-to-screen walkthrough](../developer-guide.md#follow-the-review-from-source-to-screen) |
| Selected-file views                  | [DOT](workbench-diff.dot)        | [Workbench diff guide](../../clients/web/src/components/diff/README.md)                       |
| Workbench components and state       | [DOT](workbench-state.dot)       | [How the Workbench changes](../../clients/web/src/README.md#how-the-workbench-changes)        |
| AI provider discovery and invocation | [DOT](ai-providers.dot)          | [AI provider source guide](../../crates/glassbox-ai/src/README.md)                            |

Run this command from the checkout root to regenerate the selected-file diagram.

```sh
dot -Tsvg docs/diagrams/workbench-diff.dot -o docs/diagrams/workbench-diff.svg
```

## Client flowchart

[Open the full-size SVG](client-flow.svg) to zoom and follow the nodes to their
source files in a local checkout. The chart covers the browser and Tauri
Workbench, the developer catalog and design fixture, and the requests the
client makes to the loopback host. Arrows show transitions within each area.
The Workbench areas respond independently to changes in the active review,
file selection, and user actions.

[![Glassbox client flow from startup and source selection through comparisons, discussion, analysis, sharing, settings, and developer routes](client-flow.svg)](client-flow.svg)

### Verify against the client

Start with [`app/main.tsx`](../../clients/web/src/app/main.tsx) for startup
precedence, the comparison view switch, and the event wiring. Follow the
feature state modules for transitions and the tests below for behavior.

| Flow                                                           | Client evidence                                                                                                                                                                                             | Tests                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser and desktop startup, link precedence, source changes   | [Startup links](../../clients/web/src/components/review/review-link.ts), [source state](../../clients/web/src/components/review/review-source.ts), [Tauri wrapper](../../clients/web/src-tauri/src/main.rs) | [Link parsing](../../clients/web/tests/review-link.test.mjs), [source state](../../clients/web/tests/review-source.test.mjs), [built Workbench](../../clients/web/tests/browser/workbench.test.mjs)                                                                                                                                                                 |
| File selection, order, progress, and source destinations       | [Review modules](../../clients/web/src/components/review/README.md)                                                                                                                                         | [File order](../../clients/web/tests/file-order.test.mjs), [progress](../../clients/web/tests/review-progress.test.mjs), [history](../../clients/web/tests/review-history.test.mjs), [definition lookup](../../clients/web/tests/definition-navigation.test.mjs), [outline](../../clients/web/tests/symbol-outline.test.mjs)                                        |
| Text, diagrams, and image comparison                           | [Diff modules](../../clients/web/src/components/diff/README.md)                                                                                                                                             | [Text diff](../../clients/web/tests/text-diff.test.mjs), [context](../../clients/web/tests/context-expansion.test.mjs), [Find](../../clients/web/tests/diff-find.test.mjs), [media mode](../../clients/web/tests/media-mode.test.mjs), [built Workbench](../../clients/web/tests/browser/workbench.test.mjs)                                                        |
| Discussion edits, attachments, AI citations, and saved reviews | [Discussion modules](../../clients/web/src/components/discussion/README.md)                                                                                                                                 | [Discussion](../../clients/web/tests/discussion.test.mjs), [attachments](../../clients/web/tests/attachment-preview.test.mjs), [commit links](../../clients/web/tests/discussion-commit-link.test.mjs), [saved reviews](../../clients/web/tests/saved-review-state.test.mjs)                                                                                        |
| Job start, cancellation, and result handling                   | [Analysis state](../../clients/web/src/components/analysis/analysis-state.ts)                                                                                                                               | [Analysis state](../../clients/web/tests/analysis-state.test.mjs), [built Workbench](../../clients/web/tests/browser/workbench.test.mjs)                                                                                                                                                                                                                            |
| Share, ticket delivery, and settings                           | [Handoff modules](../../clients/web/src/components/handoff/README.md), [settings modules](../../clients/web/src/components/settings/README.md)                                                              | [Handoff](../../clients/web/tests/handoff.test.mjs), [export](../../clients/web/tests/export-state.test.mjs), [appearance](../../clients/web/tests/appearance.test.mjs), [analysis settings](../../clients/web/tests/analysis-settings.test.mjs), [storage](../../clients/web/tests/storage.test.mjs), [renderers](../../clients/web/tests/renderer-state.test.mjs) |
| Developer routes                                               | [Catalog](../../clients/web/src/ux-demo/README.md), [design fixture](../../clients/web/src/design-mock/README.md)                                                                                           | [Catalog routing](../../clients/web/tests/catalog-route.test.mjs), [catalog browser tests](../../clients/web/tests/browser/catalog.test.mjs)                                                                                                                                                                                                                        |

Inspect the client-side HTTP boundary from the checkout root.

```sh
rg -n '/api/v1/' clients/web/src/app clients/web/src/components
```

Regenerate the checked-in SVG with Graphviz. To check that it matches the
source, render to stdout and compare against the checked-in file. Use the same
Graphviz version and font setup for a byte comparison.

```sh
dot -Tsvg docs/diagrams/client-flow.dot -o docs/diagrams/client-flow.svg
dot -Tsvg docs/diagrams/client-flow.dot | cmp docs/diagrams/client-flow.svg -
```
