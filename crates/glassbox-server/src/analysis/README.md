# Server analysis jobs

[`mod.rs`](mod.rs) owns job status and cancellation, and publishes results
and validated AI notes. [`input.rs`](input.rs) snapshots the selected review
input. [`preferences.rs`](preferences.rs) resolves configured providers,
approval, and model choices. [`provider.rs`](provider.rs) builds provider calls
and checks result structure. [`cache.rs`](cache.rs) handles exact-input reuse.

For a change to a job result or cache key, follow the snapshot through provider
invocation and publication. Keep results tied to the input and preserve the
existing provider identity for compatible keys. The [provider crate](../../../glassbox-ai/src/README.md)
owns subprocess transport. The [Workbench analysis guide](../../../../clients/web/src/components/analysis/README.md)
owns user controls and status.

Run `cargo test --locked -p glassbox-server --test http` from the checkout root
for the [real-host analysis fixtures](../../tests/http.rs). See the
[analysis requirements](../../../../docs/ai-providers.md) for job and cache behavior.
