# Feedback source

The [host discussion handler](../../glassbox-server/src/discussion.rs)
validates the anchor against the selected revision and applies the edit to
the [shared feedback model](../../glassbox-model/src/feedback/mod.rs).
Start with `FeedbackBundle` in [`lib.rs`](lib.rs) to follow the edit into
its durable bundle. The Markdown publication marks the editable snapshot
as committed. The writer, snapshot, and attachment files belong to the same
bundle.

- [`snapshots.rs`](snapshots.rs) lists and reopens saved bundles by comparison
  identity and deletes an owned inactive bundle.
- [`storage.rs`](storage.rs) reports usage and cleans up idle bundles. An
  active writer lease protects an open review, including after reopening.
- [`export.rs`](export.rs) writes the versioned JSON export.
  [`hotsheet.rs`](hotsheet.rs) delivers a prepared handoff to Hot Sheet and
  records delivery progress for retries.

To change what happens when a saved review is removed, follow
[`delete_saved` in the server](../../glassbox-server/src/discussion/saved.rs)
to `BundleStore::delete_for_source` in `snapshots.rs`. Verify ownership,
active leases, and repeated deletion in the [bundle tests](../tests/bundles.rs)
and [real-host discussion test](../../glassbox-server/tests/http.rs).
For a new export field, preserve the documented [JSON contract](../../../docs/feedback-export.md)
and update the [export tests](../tests/export.rs).
