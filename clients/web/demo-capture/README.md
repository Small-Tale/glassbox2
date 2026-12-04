# Deterministic capture harness

[`scene.mjs`](scene.mjs) validates scene definitions.
[`scenes.mjs`](scenes.mjs), [`flow-scenes.mjs`](flow-scenes.mjs), and
[`catalog-scenes.mjs`](catalog-scenes.mjs) describe public scenes, real
review interactions, and catalog examples. [`host.mjs`](host.mjs) builds
synthetic reviews. [`capture.mjs`](capture.mjs) drives Chromium and
records PNG and SVG frames.

[`run.mjs`](run.mjs) checks exact repeats before emitting artifacts.
The Outline scene bypasses Skia Graphite for exact comparisons across fresh
Chromium launches and aligns its selector with the nearest pixel for the PNG
after checking its original bounds (GB2-01P7T9). The image-comment,
review-tour, and Publish Feedback scenes use that override on Windows
(GB2-Q7WS1F, GB2-NPZYV9, GB2-2FE6N9).
[`archive.mjs`](archive.mjs) verifies stored digests,
[`compare.mjs`](compare.mjs) compares versions, and
[`coverage.mjs`](coverage.mjs) checks the declared inventory.

For a new scene, wait on visible application state and verify repeat bytes.
From `clients/web`, run `npm run demo:coverage -- --check` and follow the
[build and capture commands](../../../docs/demo-capture.md#run-it).
See the [capture tests](../tests/browser/demo-capture.test.mjs).
