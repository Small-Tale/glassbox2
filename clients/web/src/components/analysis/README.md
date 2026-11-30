# Workbench analysis

[`analysis-controls.tsx`](analysis-controls.tsx) exposes risk and Code
Guidance actions and status. [`analysis-state.ts`](analysis-state.ts) starts
and tracks jobs for the current source. The [review navigator](../review/README.md)
exposes narrative ordering and uses risk and narrative results to order files.
The [server analysis
guide](../../../../../crates/glassbox-server/src/analysis/README.md) owns job
execution, provider policy, and publication.

When changing an analysis action, check start, cancellation, and source
changes. Keep submission tied to the user action. Run
`node --test tests/analysis-state.test.mjs` from `clients/web`, then use the
[Workbench browser cases](../../../tests/browser/workbench.test.mjs) for a
real job and the [catalog example](../../ux-demo/demos/analysis/README.md)
for control states.
