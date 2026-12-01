# Repository scripts

[`audit-dependencies.sh`](audit-dependencies.sh) checks the web and Rust
dependency locks. The [audit requirements](../docs/dependency-audit.md)
describe its scope and exception records. [`measure-analysis.mjs`](measure-analysis.mjs)
runs synthetic comparisons through a built server and an Apple adapter
to measure analysis duration. Its required binary paths are explicit
arguments, followed by optional fixture and mode filters.

## Verified ticket worktree cleanup

Run [verified-worktree-cleanup.mjs](verified-worktree-cleanup.mjs) after a direct
Hot Sheet ticket is closed and released (GB2-4VGT9V). Pass the registered
shipping checkout, its Hot Sheet store, the ticket's `.worktrees/<SLUG>` path,
and the full SHA from a successful **Kerf scaffold** push run on `main`.
The SHA must cover the ticket's recorded `CI gate commit`. The command uses
Git, Hot Sheet CLI, GitHub CLI, and `lsof`. Fetch `origin/main` if the referenced
remote commit is missing locally.

```sh
node scripts/verified-worktree-cleanup.mjs \
  --project . --store ../glassbox2.hs2 --ticket GB2-EXAMPLE \
  --worktree .worktrees/GB2-EXAMPLE --shipping "$shipping_sha" --dry-run
```

The dry run prints the source commit, its matching shipping commits, and the
CI run. Cherry-pick matching preserves whitespace with Git's verbatim patch
IDs. Remove `--dry-run` to archive the source commit under
`refs/glassbox/cleanup-source/` and remove the clean, idle worktree and its
ticket branch. If the worktree is removed and the branch cannot be removed,
the command returns `partial` with a reason and exits 2. Resolve the reason
and repeat the same command. Coordinated assignments require a reviewed
integration record and are outside the direct-ticket command.

Exercise the command on disposable repositories with
`node --test scripts/verified-worktree-cleanup.test.mjs`.

The [web scripts](../clients/web/scripts/README.md) own local build and CLI
installation.
