# Feedback bundle tests

[`bundles.rs`](bundles.rs) checks persistence, reopening, and leases.
[`storage.rs`](storage.rs) checks bundle usage and cleanup.
[`export.rs`](export.rs) checks the exported JSON against the
[golden fixture](fixtures/feedback-export-v1.json). Run
`cargo test --locked -p glassbox-feedback` from the checkout root.

The [feedback source guide](../src/README.md) traces each operation from
the host to the store. Use synthetic review data for new fixtures.
