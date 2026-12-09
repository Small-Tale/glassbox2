# Host integration tests

[`http.rs`](http.rs) drives the local HTTP API. [`launch.rs`](launch.rs)
and [`lifecycle.rs`](lifecycle.rs) cover process and host readiness.
The review suites cover [files](review_files.rs), [attachments](review_attachments.rs),
[commit links](review_commit_links.rs), [comment moves](review_move.rs),
[symbol outlines](review_outline.rs), and [review progress](review_progress.rs).
[`plugins.rs`](plugins.rs) covers the desktop file chooser for Settings > Plugins paths.

The `fixtures/` folder holds synthetic provider, opener, renderer, and
language inputs. Keep each test isolated from the developer's running host
and stores. Suites that spawn the host binary pass store directories in its
environment; suites that start `LocalHost` in process call
[`common::isolated_home()`](common/mod.rs) first, which points the settings,
feedback and analysis-cache stores at one temporary folder for the test binary
(`GB2-NCTNQJ`). This deliberately deviates from isolating through Cargo
`[env]`, which would also redirect `cargo run -p glassbox-server` away from a
person's real settings. Run `cargo test --locked -p glassbox-server --test <suite>` from
the checkout root. See the [server source guide](../src/README.md) for
route ownership.
