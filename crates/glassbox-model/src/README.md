# Shared model source

[`lib.rs`](lib.rs) exposes the client-neutral Rust contracts used by the
comparison core, host, and clients.

- [`comparison.rs`](comparison.rs) and [`difftool.rs`](difftool.rs) describe sources, file identity, and launches.
- [`content.rs`](content.rs) describes selected-file content and its variants.
- [`analysis.rs`](analysis.rs) and [`settings.rs`](settings.rs) describe analysis results and saved preferences.
- The [feedback module](feedback/README.md) owns threads, replies, and review anchors.

For a new persisted or wire field, inspect its serde defaults and the server
and browser consumers before changing the shape. Run
`cargo test --locked -p glassbox-model` from the checkout root, then run the
affected host or browser tests for the changed contract.
