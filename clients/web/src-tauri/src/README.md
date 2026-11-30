# Native desktop source

[`main.rs`](main.rs) starts the shared loopback host, opens the Tauri window,
and applies same-window and new-window navigation policy. The
[wrapper guide](../README.md) covers native configuration and the test command.

To change external navigation, start with the navigation helpers and their
unit tests in [`main.rs`](main.rs). Check installed-window evidence in the
[release verification record](../../../../docs/release-verification.md).
