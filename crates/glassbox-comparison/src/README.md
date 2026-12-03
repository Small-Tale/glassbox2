# Comparison source

The host calls this crate after resolving a review source. Start with
[`git.rs`](git.rs) for repository discovery and revision modes, and
[`paths.rs`](paths.rs) for direct comparisons and difftool snapshots.
The [Git requirements](../../../docs/git-review.md) and
[direct comparison requirements](../../../docs/direct-comparison.md) define
the inputs and which side is read in each mode.

[`content.rs`](content.rs) chooses text hunks, media, a missing LFS object, or
binary content for a selected entry. [`lfs.rs`](lfs.rs) resolves supported
local LFS objects. The [host selected-file route](../../glassbox-server/src/review_files.rs)
checks the index and path against the current file list before asking for
content. The host uses `review_git_roster` to get current Git paths and source
revisions without generating the full patch. `review_git` still returns the
patch with the file list. Requests for bytes on one side read that side's
source (`GB2-GPZFM8`). The [Workbench guide](../../../clients/web/src/README.md) picks up
the rendering path from the response.

To change how a range selects Git inputs, start in `diff_sources` in `git.rs`.
Keep both content sides bound to their resolved trees. Check rename paths and
working-tree independence with the [Git fixtures](../tests/git.rs), then use
the [built range review](../../../clients/web/tests/browser/workbench.test.mjs)
when the change affects what the user sees.
