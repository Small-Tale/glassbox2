# Local diagram renderer source

[`main.rs`](main.rs) reads a renderer request from stdin, selects the
configured Graphviz, Mermaid, or PlantUML command, and returns a JSON reply
with rendered SVG or an unavailable outcome.
[`process.rs`](process.rs) owns subprocess completion, deadlines, and reaping.
The [server diagram module](../../glassbox-server/src/diagrams.rs) selects
renderable content and owns presentation of adapter errors.

For a new renderer failure case, keep the protocol's input and output bounds
and exercise the [protocol tests](../tests/protocol.rs) with
`cargo test --locked -p glassbox-render-local` from the checkout root. The
[plugin requirements](../../../docs/content-plugins.md) describe supported
formats and setup.
