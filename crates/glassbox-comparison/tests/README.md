# Comparison integration tests

[`git.rs`](git.rs) uses disposable Git repositories to verify revisions,
path identity, and file content. [`paths.rs`](paths.rs) constructs temporary
path pairs and directory trees. Run
`cargo test --locked -p glassbox-comparison` from the checkout root.

Use the [source guide](../src/README.md) to choose the correct mode and check
where each side gets its bytes before changing an assertion.
