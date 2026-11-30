# Rust workspace

The [workspace manifest](../Cargo.toml) includes the crates below. The
[developer guide](../docs/developer-guide.md) traces a review across the CLI,
host, comparison core, and Workbench. Run Cargo commands from the checkout
root. Use `cargo test --locked -p <crate>` for an affected crate, and run the
server and browser tests for a change that crosses their API boundary.

| Crate                   | Owns and where to start                                                                                                                                                 | Verification                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `glassbox-cli`          | Terminal launch and Git difftool registration. [CLI source guide](glassbox-cli/src/README.md)                                                                           | [Test guide](glassbox-cli/tests/README.md)          |
| `glassbox-server`       | Loopback HTTP, lifecycle, and orchestration of a review. [Server source guide](glassbox-server/src/README.md)                                                           | [Test guide](glassbox-server/tests/README.md)       |
| `glassbox-comparison`   | Git and direct comparison inputs, file identity, and diff content. [Comparison source guide](glassbox-comparison/src/README.md)                                         | [Test guide](glassbox-comparison/tests/README.md)   |
| `glassbox-feedback`     | Durable feedback, lease-protected snapshots, and export. [Feedback source guide](glassbox-feedback/src/README.md)                                                       | [Test guide](glassbox-feedback/tests/README.md)     |
| `glassbox-ai`           | Provider discovery, subprocess contract, and local HTTP adapter. [AI source guide](glassbox-ai/src/README.md)                                                           | [Test guide](glassbox-ai/tests/README.md)           |
| `glassbox-render-local` | Graphviz, Mermaid, and PlantUML executable adapter. [Renderer source guide](glassbox-render-local/src/README.md)                                                        | [Test guide](glassbox-render-local/tests/README.md) |
| `glassbox-model`        | [Shared model guide](glassbox-model/src/README.md) for comparison, settings, analysis, and feedback. Keep the wire representation compatible with existing client data. | [Test guide](glassbox-model/tests/README.md)        |
| `glassbox-settings`     | [Settings source guide](glassbox-settings/src/README.md) with versioned JSON, locking, and atomic replacement. [Settings requirements](../docs/settings.md)             | [Test guide](glassbox-settings/tests/README.md)     |

For a saved setting, start with `SettingsStore` in
[`glassbox-settings`](glassbox-settings/src/lib.rs). Follow its public methods
to the host route and the corresponding [client state](../clients/web/src/README.md).
Keep old settings files readable, and test a read, update, and reload with
the [settings fixtures](glassbox-settings/tests/settings.rs).
