# AI and diagram adapters

The host owns the policy for invoking an adapter. The adapter owns how the
request runs and how the result is returned to the host.

## Review analysis

The [AI adapter index](ai/README.md) lists the provider executables in this folder.

Start with [provider discovery and the stdio contract](../crates/glassbox-ai/src/README.md).
The [local HTTP adapter](../crates/glassbox-ai/src/local.rs) talks to a
loopback model server. The optional
[Apple Foundation Models adapter](ai/apple-foundation/README.md) runs
on-device on a supported Mac. The [analysis host](../crates/glassbox-server/src/analysis/mod.rs)
manages jobs and [provider preferences](../crates/glassbox-server/src/analysis/preferences.rs)
determine which approved adapter and model the user can choose.

To change the model-list response, trace `list_models` through the protocol
and the relevant adapter. Keep discovery free of process launches. Preserve
the invocation deadline, cancellation, and message bounds when changing the
contract. Use `cargo test --locked -p glassbox-ai` and the
[provider fixtures](../crates/glassbox-ai/tests/provider.rs). The
[analysis requirements](../docs/ai-providers.md) describe the fixture and
real-engine smoke commands.

## Diagram comparison

The [server diagram module](../crates/glassbox-server/src/diagrams.rs)
detects supported formats and calls the configured renderer.
The [local renderer executable](../crates/glassbox-render-local/src/README.md)
adapts Graphviz, Mermaid, and PlantUML. Its [process layer](../crates/glassbox-render-local/src/process.rs)
handles subprocess input, output, and lifetime.

To add or change an editor-facing renderer error, trace the adapter result
through the server before changing the dialog. Keep rendering bounded and
preserve the source diff when rendering fails. Verify with
`cargo test --locked -p glassbox-render-local` and the
[renderer protocol tests](../crates/glassbox-render-local/tests/protocol.rs).
The [content plugin requirements](../docs/content-plugins.md) cover supported
formats, setup, and rendering behavior.
