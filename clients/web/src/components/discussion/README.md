# Workbench discussion

[`discussion-state.ts`](discussion-state.ts) routes thread selection, edits,
and relocation. [`discussion-inspector.tsx`](discussion-inspector.tsx) renders the inspector
and thread controls, and [`relocation-offer.tsx`](relocation-offer.tsx)
presents a suggested line. [`saved-review-state.ts`](saved-review-state.ts)
and [`saved-review-dialog.tsx`](saved-review-dialog.tsx) handle listing,
reopening, and deleting saved reviews.

For a line-comment change, follow the [diff line cursor](../diff/line-cursor.ts), which
dispatches `LINE_COMMENT_EVENT`, into this folder and then into the [host and bundle store](../../../../../crates/glassbox-feedback/src/README.md).
Keep line and image anchors tied to the selected revision. Run
`node --test tests/discussion.test.mjs tests/saved-review-state.test.mjs`
from `clients/web`. The [built Workbench tests](../../../tests/browser/workbench.test.mjs)
exercise relocation and restoring discussions after restart.
