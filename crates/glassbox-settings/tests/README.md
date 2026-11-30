# Settings persistence tests

[`settings.rs`](settings.rs) checks preference round trips and reviewed-file
persistence through the [settings store](../src/README.md). For a new field,
test reading existing data and reopening after an update. Run
`cargo test --locked -p glassbox-settings --test settings` from the checkout root.
