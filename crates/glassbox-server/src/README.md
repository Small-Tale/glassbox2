# Glassbox server source

Start with [`lib.rs`](lib.rs) for the loopback host and HTTP routes. The
[developer guide](../../../docs/developer-guide.md) follows those routes from a
commit-range launch through the first rendered diff.

## Find the saved-review handlers

The Saved Reviews dialog lists, reopens, and deletes feedback for the current
comparison. The route registrations are in [`lib.rs`](lib.rs). Follow them to
[`discussion/saved.rs`](discussion/saved.rs) for both handlers and their
request and response types (`GB2-TQ84M6`). The
[product requirements](../../../docs/feedback.md#saved-reviews)
describe what users can open or delete.

[`discussion.rs`](discussion.rs) owns the live discussion map, the common
comparison identity, and thread mutations. The saved-review handlers use that
identity to scope stored bundles. Reopening checks and updates the live map
under its mutex, and deletion respects the bundle’s active lease. The durable
lookup, reopening and deletion operations live in the
[feedback crate](../../glassbox-feedback/src/snapshots.rs).

To change the response when a reviewer deletes an open bundle, start with
`delete_saved` in `discussion/saved.rs`. The
[real-host discussion test](../tests/http.rs) exercises confirmation, foreign
comparison identity, active leases, deletion, and repeated deletion. The
[bundle tests](../../glassbox-feedback/tests/bundles.rs) exercise store-level
ownership and leases, and the
[Workbench tests](../../../clients/web/tests/browser/workbench.test.mjs)
exercise the Saved Reviews controls after restarting the host.
