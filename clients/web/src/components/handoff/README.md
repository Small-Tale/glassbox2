# Workbench sharing and export

[`share-menu.tsx`](share-menu.tsx) exposes sharing actions.
[`handoff-state.ts`](handoff-state.ts) prepares the published feedback and
the copyable instruction. [`export-dialog.tsx`](export-dialog.tsx) and
[`export-state.ts`](export-state.ts) handle ticket delivery. The
[host export route](../../../../../crates/glassbox-server/src/export.rs)
and the [feedback crate](../../../../../crates/glassbox-feedback/src/README.md)
own durable publication and delivery.

For a delivery change, check pending, success, partial failure, and retry
through the [handoff tests](../../../tests/handoff.test.mjs) and
[export state tests](../../../tests/export-state.test.mjs). Run both from
`clients/web` with `node --test tests/handoff.test.mjs tests/export-state.test.mjs`.
See the [feedback requirements](../../../../../docs/feedback.md) for the
handoff and ticket delivery behavior.
