# Workbench developer catalog

[`main.tsx`](main.tsx) mounts the catalog. [`catalog.ts`](catalog.ts) groups
the [examples](demos/README.md), which use production Workbench components
and synthetic state. [`kerf.components.json`](../../kerf.components.json)
links those components to their examples.

For a component state change, update the closest example and run
`npm run catalog:generate` and `npm run catalog:check` from `clients/web`.
Open `/ux-demo/` locally and verify the state through the
[catalog browser tests](../../tests/browser/catalog.test.mjs) where appropriate.

Component entries preview one production component at a time. Entries tagged
**Composition** show related components working together. Original links to
the text, image, discussion, analysis, Find, and share compositions still work.

**Capture Region** passes the selected entry and page URL to UX Review. It
appears on the local Vite development and preview servers and in a catalog
served by `npm run dev:rebuild`. See the [local rebuild guide](../../../../docs/hosting.md#local-rebuild-and-launch).
