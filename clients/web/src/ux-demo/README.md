# Workbench developer catalog

[`main.tsx`](main.tsx) mounts the catalog. [`catalog.ts`](catalog.ts) groups
the [examples](demos/README.md), which use production Workbench components
and synthetic state. [`kerf.components.json`](../../kerf.components.json)
links those components to their examples.

For a component state change, update the closest example and run
`npm run catalog:generate` and `npm run catalog:check` from `clients/web`.
Open `/ux-demo/` locally and verify the state through the
[catalog browser tests](../../tests/browser/catalog.test.mjs) where appropriate.
