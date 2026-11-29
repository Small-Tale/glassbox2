# Rust workspace

The [workspace manifest](../Cargo.toml) includes the crates below. The
[developer guide](../docs/developer-guide.md) traces a review across the CLI,
host, comparison core, and Workbench. Run Cargo commands from the checkout
root. Use `cargo test --locked -p <crate>` for an affected crate, and run the
server and browser tests for a change that crosses their API boundary.

| Crate | Owns and where to start | Verification |
| --- | --- | --- |
| `glassbox-cli` | Terminal launch and Git difftool registration. [CLI source guide](glassbox-cli/src/README.md) | [Difftool integration](glassbox-cli/tests/difftool.rs) and [registration](glassbox-cli/tests/register.rs) |
| `glassbox-server` | Loopback HTTP, lifecycle, and orchestration of a review. [Server source guide](glassbox-server/src/README.md) | [Real-host tests](glassbox-server/tests/) |
| `glassbox-comparison` | Git and direct comparison inputs, file identity, and diff content. [Comparison source guide](glassbox-comparison/src/README.md) | [Git repositories](glassbox-comparison/tests/git.rs) and [path pairs](glassbox-comparison/tests/paths.rs) |
| `glassbox-feedback` | Durable feedback, lease-protected snapshots, and export. [Feedback source guide](glassbox-feedback/src/README.md) | [Bundle tests](glassbox-feedback/tests/bundles.rs) and [export tests](glassbox-feedback/tests/export.rs) |
| `glassbox-ai` | Provider discovery, subprocess contract, and local HTTP adapter. [Adapter guide](../plugins/README.md) | [Provider contract tests](glassbox-ai/tests/provider.rs) |
| `glassbox-render-local` | Graphviz, Mermaid, and PlantUML executable adapter. [Adapter guide](../plugins/README.md) | [Renderer protocol tests](glassbox-render-local/tests/protocol.rs) |
| `glassbox-model` | Shared comparison, settings, analysis, and [feedback types](glassbox-model/src/feedback/mod.rs). Keep the wire representation compatible with existing client data. | [Feedback model tests](glassbox-model/tests/feedback.rs) |
| `glassbox-settings` | [Settings store](glassbox-settings/src/lib.rs) with versioned JSON, locking, and atomic replacement. [Settings requirements](../docs/settings.md) | [Settings tests](glassbox-settings/tests/settings.rs) |

For a saved setting, start with `SettingsStore` in
[`glassbox-settings`](glassbox-settings/src/lib.rs). Follow its public methods
to the host route and the corresponding [client state](../clients/web/src/README.md).
Keep old settings files readable, and test a read, update, and reload with
the [settings fixtures](glassbox-settings/tests/settings.rs).
