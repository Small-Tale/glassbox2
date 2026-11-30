# AI provider tests

[`provider.rs`](provider.rs) exercises the JSON provider exchange.
[`tool_plugins.rs`](tool_plugins.rs) exercises structured-tool discovery,
model metadata, subprocess outcomes, and cancellation. The
[structured-tool fixture](fixtures/structured_tool.rs) runs as an isolated
test executable. See the [AI source guide](../src/README.md) for the transport
boundary. From the checkout root, run `cargo test --locked -p glassbox-ai`.
