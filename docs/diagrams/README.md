# Developer diagrams

The Graphviz sources and rendered SVGs are checked in together so the guides
render directly in a checkout.

| Diagram                              | Source                           | Used in                                                                                       |
| ------------------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------- |
| Glassbox architecture                | [DOT](glassbox-architecture.dot) | [Developer guide](../developer-guide.md)                                                      |
| Commit-range sequence                | [DOT](commit-range-review.dot)   | [Source-to-screen walkthrough](../developer-guide.md#follow-the-review-from-source-to-screen) |
| Selected-file views                  | [DOT](workbench-diff.dot)        | [Workbench diff guide](../../clients/web/src/components/diff/README.md)                       |
| Workbench components and state       | [DOT](workbench-state.dot)       | [How the Workbench changes](../../clients/web/src/README.md#how-the-workbench-changes)        |
| AI provider discovery and invocation | [DOT](ai-providers.dot)          | [AI provider source guide](../../crates/glassbox-ai/src/README.md)                            |

Run this command from the checkout root to regenerate the selected-file diagram.

```sh
dot -Tsvg docs/diagrams/workbench-diff.dot -o docs/diagrams/workbench-diff.svg
```
