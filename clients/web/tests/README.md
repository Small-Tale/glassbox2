# Web client tests

This directory covers isolated state, TypeScript contracts, catalog metadata,
and source policy. The [browser tests](browser/README.md) drive built
Workbench and catalog routes.

From `clients/web`, use `npm run check` for the package gate or
`node --test tests/<file>.test.mjs` for a focused case. Start with the
[feature guide](../src/components/README.md) to locate the relevant test.
Mock the external dependency at its contract and keep input and state
transitions visible in the assertions.
