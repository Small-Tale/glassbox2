# Repository scripts

[`audit-dependencies.sh`](audit-dependencies.sh) checks the web and Rust
dependency locks. The [audit requirements](../docs/dependency-audit.md)
describe its scope and exception records. [`measure-analysis.mjs`](measure-analysis.mjs)
runs synthetic comparisons through a built server and an Apple adapter
to measure analysis duration. Its required binary paths are explicit
arguments, followed by optional fixture and mode filters.

The [web scripts](../clients/web/scripts/README.md) own local build and CLI
installation.
