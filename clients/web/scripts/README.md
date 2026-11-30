# Web build tooling

[`rebuild.mjs`](rebuild.mjs) builds the Rust host and launcher, builds and
stages the matching web assets, and installs the launcher for the selected
profile. The [launcher requirements](../../../docs/hosting.md#local-rebuild-and-launch)
describe host reuse and activation of a completed build.

For a launcher build change, exercise `npm run dev:rebuild` and
`npm run prod:rebuild` from `clients/web`, then open a two-commit review
from a disposable Git checkout. The [host launch tests](../../../crates/glassbox-server/tests/launch.rs)
verify host reuse and rebuild transitions.
