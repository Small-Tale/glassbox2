# Host integration tests

[`http.rs`](http.rs) drives the local HTTP API. [`launch.rs`](launch.rs)
and [`lifecycle.rs`](lifecycle.rs) cover process and host readiness.
The review suites cover [files](review_files.rs), [attachments](review_attachments.rs),
[commit links](review_commit_links.rs), [comment moves](review_move.rs),
[symbol outlines](review_outline.rs), and [review progress](review_progress.rs).

The `fixtures/` folder holds synthetic provider, opener, renderer, and
language inputs. Keep each test isolated from the developer's running host
and stores. Run `cargo test --locked -p glassbox-server --test <suite>` from
the checkout root. See the [server source guide](../src/README.md) for
route ownership.
