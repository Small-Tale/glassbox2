# Saved review routes

[`saved.rs`](saved.rs) lists, reopens, and deletes saved reviews. The
[parent discussion module](../discussion.rs) owns live thread updates and
anchor validation. The [bundle store](../../../glassbox-feedback/src/snapshots.rs)
owns persisted snapshots and deletion. Reopening a saved review restores its
editable discussion even when a previously discussed file has left the diff.

For a deletion change, follow `delete_saved` into the store and check the
active-review lease. Run `cargo test --locked -p glassbox-server --test http`
from the checkout root. Use the [Workbench browser tests](../../../../clients/web/tests/browser/workbench.test.mjs)
for the real saved-review dialog and restart flow.
