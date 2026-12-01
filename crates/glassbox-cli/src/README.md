# CLI source

[`main.rs`](main.rs) routes CLI invocations. The locally installed browser
launcher resolves two commits or discovers the worktree root in
[`local_review.rs`](local_review.rs) and asks the matching server build to
open the review. Without arguments it opens unstaged changes inside Git or
the source picker outside Git. Git options and explicit
client overrides go through the Git difftool path documented in the
[Git review guide](../../../docs/git-review.md).

- [`register.rs`](register.rs) owns scoped Git config changes. Registration
  preserves other tools' entries and restores the earlier default when removed.
- [`group.rs`](group.rs) stages the files of one Git difftool invocation and
  opens a single review from the final launch. Keep concurrent runs isolated
  and keep staged inputs alive until the selected client exits.
- The [server launcher](../../glassbox-server/src/local_build.rs) owns the
  browser URL and host reuse. The [developer guide](../../../docs/developer-guide.md)
  traces those inputs into a Workbench diff.

To change which invocations enter the local browser path, start at `run` and
`local_review::open`. Verify the [difftool tests](../tests/difftool.rs), where
Git launches against fixture repositories. Use the
[server launch tests](../../glassbox-server/tests/launch.rs) for host reuse
and the linked Workbench regression for startup selection.
