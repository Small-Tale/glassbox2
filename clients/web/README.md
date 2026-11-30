# Web client

The browser client and desktop wrapper share the [Workbench](src/README.md).
[`package.json`](package.json) defines the package commands and
[`vite.config.mjs`](vite.config.mjs) defines the built Workbench and catalog
HTML entry points. The design fixture has a separate development HTML entry. The
[UI conventions](docs/ui-conventions.md) describe how Glassbox uses Kerf.

- [Application source](src/README.md) and [local build scripts](scripts/README.md)
- [Desktop wrapper](src-tauri/README.md) and [design fixture](src/design-mock/README.md)
- [Tests](tests/README.md), [developer catalog](src/ux-demo/README.md), and [demo captures](demo-capture/README.md)

Run `npm ci` once from this directory, then `npm run check` for formatting,
lint, types, catalog checks, unit tests, and the production bundle.
`npm run dev` serves the web client and catalog. The
[developer guide](../../docs/developer-guide.md) explains the shared host,
the installed CLI, and how to test a real review.
