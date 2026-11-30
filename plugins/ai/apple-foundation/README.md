# Apple Foundation Models adapter

[`provider.swift`](provider.swift) reads a versioned Glassbox invocation
and uses Foundation Models on supported Macs. Keep its availability
response and structured result compatible with the
[provider contract](../../../docs/ai-providers.md).

For a prompt or result change, start with the invocation and result types
in the Swift file, then check its host consumer in
[`analysis/provider.rs`](../../../crates/glassbox-server/src/analysis/provider.rs).
The [verification instructions](../../../docs/ai-providers.md#verification)
include building the adapter and checking a real model on a supported Mac.
