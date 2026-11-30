# Catalog examples by feature

These examples mount the [production components](../../components/README.md)
with deterministic fixtures. [The catalog registry](../catalog.ts) owns
their display order. Keep review interactions in the production
component and give example controls a reset.

- [Analysis](analysis/README.md) and [diff](diff/README.md)
- [Discussion](discussion/README.md) and [handoff](handoff/README.md)
- [Review navigation](review/README.md) and [settings](settings/README.md)

From `clients/web`, use `npm run catalog:check` to verify registration.
The [catalog browser tests](../../../tests/browser/catalog.test.mjs) drive
example interactions.
