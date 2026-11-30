# Local renderer protocol tests

[`protocol.rs`](protocol.rs) starts the real adapter with the
[synthetic tool fixture](fixtures/tool.rs). It exercises request handling,
SVG output, and failure reporting without installing production renderers.
Run `cargo test --locked -p glassbox-render-local` from the checkout root.
The [renderer source guide](../src/README.md) locates protocol and process
behavior.
