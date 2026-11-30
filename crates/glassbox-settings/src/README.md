# Settings source

Start with `SettingsStore` in [`lib.rs`](lib.rs). It reads versioned local
JSON, serializes updates through a lock, and replaces settings files atomically.
The [shared settings model](../../glassbox-model/src/settings.rs) defines the
stored shape. The host and Workbench own the controls and request handlers.

When adding a preference, preserve readability of older settings and test
reading, updating, and reopening the file. Run
`cargo test --locked -p glassbox-settings` from the checkout root. See the
[settings tests](../tests/settings.rs) and [requirements](../../../docs/settings.md).
