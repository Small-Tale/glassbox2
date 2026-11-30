# Built browser tests

[`workbench.test.mjs`](workbench.test.mjs) launches a real host with disposable
review data. [`catalog.test.mjs`](catalog.test.mjs) drives the built developer
catalog. [`demo-capture.test.mjs`](demo-capture.test.mjs) checks the
[deterministic capture harness](../../demo-capture/README.md).

Build the Rust server and web bundle before running `npm run test:browser`
from `clients/web`. Use a test name to isolate a case, such as
`node --test --test-name-pattern=GB2-EVPW1F tests/browser/workbench.test.mjs`.
The [developer guide](../../../../docs/developer-guide.md#change-the-initial-selection)
lists the build commands. Use isolated fixtures and wait for the state
the real interaction needs.
