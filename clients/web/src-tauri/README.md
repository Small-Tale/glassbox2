# Tauri wrapper

The [native source guide](src/README.md) explains how [`src/main.rs`](src/main.rs) opens the native window and starts the shared
[`LocalHost`](../../../crates/glassbox-server/src/lib.rs) in the same process.
The [host requirements](../../../docs/hosting.md#manual-host-launch) describe
debug and packaged assets. The [web guide](../src/README.md) covers the
Workbench rendered inside the window.

`tauri.conf.json` describes the desktop application and bundle. The
`icons/` folder contains bundle assets. The native
entry owns the origin boundary, including when to keep a link in the review
window and when to send a web URL to the default browser. Use the shared
server contract when changing review behavior across desktop and browser.

To change how a new-window request is handled, start with
`new_window_navigation` in `src/main.rs` and its nearby tests. Build the web
assets from `clients/web`, then run
`cargo test --locked --manifest-path clients/web/src-tauri/Cargo.toml` from the
checkout root. The [release verification record](../../../docs/release-verification.md)
lists installed-package and native interaction checks.
