// GB2-N7C83S: which file the discussion acts on, and the anchor for one of its lines, whether one file shows or
// several show as cards.

import type { selectedDiff } from '../components/diff/selected-diff.js';
import type { Anchor, DiscussionState, Side } from '../components/discussion/discussion-state.js';
import type { ReviewSourceState } from '../components/review/review-source.js';
import type { SelectedFilesState } from '../components/review/selected-files.js';

export function createDiscussionTarget(
  source: ReviewSourceState,
  diff: ReturnType<typeof selectedDiff>,
  cards: SelectedFilesState,
  discussion: DiscussionState,
) {
  const selectedFile = () => {
    const index = source.selected.value;
    return index === undefined ? undefined : source.review.value?.files[index];
  };

  /** The text card the discussion follows: the targeted card's file, else the selected file's. */
  function cardPath() {
    const path = discussion.target.value ?? selectedFile()?.path;
    return path !== undefined && cards.textRevision(path) !== undefined ? path : undefined;
  }

  /** A line of `path`, or of the file the discussion follows, at that file's revision. */
  function anchorFor(side: Side, line: number, path = discussion.currentPath()): Anchor | undefined {
    const content = diff.result.value;
    const revision =
      selectedFile()?.path === path && content?.kind === 'text' ? content.revision : cards.textRevision(path ?? '');
    if (path === undefined || revision === undefined) return undefined;
    return { side, path, revision, target: { kind: 'line', start: line, end: line } };
  }

  return { cardPath, anchorFor };
}
