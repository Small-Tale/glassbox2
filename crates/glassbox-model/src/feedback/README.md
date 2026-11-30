# Feedback model

[`mod.rs`](mod.rs) defines discussion threads, replies, and attachments.
[`anchor.rs`](anchor.rs) describes the review locations they refer to,
including lines, image regions, and whole images. Keep the side and revision
in the anchor when changing its representation.

For a new anchor field, trace validation through the
[discussion handler](../../../glassbox-server/src/discussion.rs) and storage
through the [feedback crate](../../../glassbox-feedback/src/README.md).
Check old serialized inputs in the [model tests](../../tests/feedback.rs) with
`cargo test --locked -p glassbox-model --test feedback` from the checkout root.
See the [feedback requirements](../../../../docs/feedback.md) for the
contract.
