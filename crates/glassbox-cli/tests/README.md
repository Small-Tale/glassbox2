# CLI integration tests

[`difftool.rs`](difftool.rs) checks Git difftool launch arguments and grouped
file sessions. [`register.rs`](register.rs) checks Git configuration and
registration scope. Use the [CLI source guide](../src/README.md) to locate
the command handler. Run `cargo test --locked -p glassbox-cli` from the checkout
root. Host reuse and commit-range startup also have
[server launch tests](../../glassbox-server/tests/launch.rs).
