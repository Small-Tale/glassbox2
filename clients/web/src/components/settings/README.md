# Workbench settings

[`appearance-state.ts`](appearance-state.ts) and
[`appearance-menu.tsx`](appearance-menu.tsx) manage theme selection.
[`analysis-settings-state.ts`](analysis-settings-state.ts) and
[`analysis-settings-dialog.tsx`](analysis-settings-dialog.tsx) manage
approved providers and models, and
[`code-guidance-settings.tsx`](code-guidance-settings.tsx) shows the Code
Guidance topics saved with them. Renderer and storage
controls use [`renderer-state.ts`](renderer-state.ts) and
[`storage-state.ts`](storage-state.ts) for host state and actions.

For a model-selection change, verify that opening settings and choosing a
model keep analysis opt-in. The [settings state tests](../../../tests/analysis-settings.test.mjs)
and [built Workbench tests](../../../tests/browser/workbench.test.mjs)
exercise that flow. The [settings requirements](../../../../../docs/settings.md)
and [Rust settings guide](../../../../../crates/glassbox-settings/src/README.md)
describe persistence and its compatibility requirements.
