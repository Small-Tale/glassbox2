# Shared model tests

[`feedback.rs`](feedback.rs) checks the serialized discussion and anchor
shapes. Use it when changing the [feedback model](../src/feedback/README.md),
especially for older data that omits a newly optional field. From the
checkout root, run `cargo test --locked -p glassbox-model --test feedback`.
