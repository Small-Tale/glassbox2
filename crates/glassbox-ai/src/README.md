# AI provider source

This crate discovers and invokes review analysis providers. The [server analysis
guide](../../glassbox-server/src/analysis/README.md) owns provider approval,
job state, and publication of review results.

![The host filters discovered providers by approval. A Workbench analysis action starts a host job that can invoke the approved provider through JSON stdio or a Claude Code structured call.](../../../docs/diagrams/ai-providers.svg)

| File                                           | Where to start                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`lib.rs`](lib.rs)                             | JSON manifest discovery, the shared invocation types, and the bounded stdin/stdout exchange.           |
| [`tool_plugins.rs`](tool_plugins.rs)           | Structured-call profile discovery, executable lookup, declared models, and the Claude Code invocation. |
| [`hotsheet-claude.toml`](hotsheet-claude.toml) | The bundled Claude Code profile.                                                                       |
| [`local.rs`](local.rs)                         | The local HTTP provider executable, including model listing and generation.                            |

For a new model-list behavior, start with `discover_providers` in
[`tool_plugins.rs`](tool_plugins.rs). Keep discovery free of process launches.
Keep invocation deadlines, cancellation, and output limits when changing
execution. The [provider contract](../../../docs/ai-providers.md) documents
the supported manifest and request shapes.

From the checkout root, run `cargo test --locked -p glassbox-ai`. See the
[provider tests](../tests/provider.rs) for JSON exchange and the
[structured tool tests](../tests/tool_plugins.rs) for discovery and invocation.
