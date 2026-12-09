import type { TreeListSelectionChange } from '@kerfjs/ui/wire-tree-list';
import { batch } from 'kerfjs';

import { applyTreeSelection, contextSelection } from './file-selection.ts';
import type { ReviewSourceState } from './review-source.js';

/**
 * GB2-51GSNA: applies a selection request from the Changed Files tree. A plain click on a folder expands or collapses
 * it; otherwise the set, its anchor and the active file change together, and `onFileSelect` hears each file opened.
 */
export function fileSelectionHandler(
  treeId: string,
  state: ReviewSourceState,
  onFileSelect?: (index: number) => void,
  root?: ParentNode,
) {
  return (change: TreeListSelectionChange) => {
    if (change.treeId !== treeId) return;
    // GB2-NXF851: keep the set in the order the list shows it, which the comparison's cards follow.
    const shown = Array.from(
      root?.querySelectorAll<HTMLElement>(`#${CSS.escape(treeId)} [data-item-id^="file:"]`) ?? [],
      (row) => row.dataset.itemId,
    );
    const position = (id: string) => {
      const found = shown.indexOf(id);
      return found === -1 ? shown.length : found;
    };
    const ordered = { ...change, selected: [...change.selected].sort((a, b) => position(a) - position(b)) };
    const result = applyTreeSelection(ordered, state.selected.peek());
    if (result.kind === 'folder') {
      const collapsed = new Set(state.collapsed.peek());
      if (collapsed.has(result.id)) collapsed.delete(result.id);
      else collapsed.add(result.id);
      state.collapsed.value = collapsed;
      return;
    }
    const { selection, chosen } = result;
    batch(() => {
      if (selection.active !== state.selected.peek()) state.fileActionStatus.value = '';
      state.fileSelection.value = selection;
      state.selected.value = selection.active;
    });
    if (chosen && selection.active !== undefined) onFileSelect?.(selection.active);
  };
}

/** A context menu on a file row keeps the group it opens in, or selects just that row. */
export function selectForContextMenu(state: ReviewSourceState, row: number) {
  const selection = contextSelection(state.fileSelection.peek(), state.selected.peek(), row);
  batch(() => {
    if (selection.active !== state.selected.peek()) state.fileActionStatus.value = '';
    state.fileSelection.value = selection;
    state.selected.value = selection.active;
  });
}
