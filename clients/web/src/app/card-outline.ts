// GB2-5WBQE7: resolve and reveal a declaration from any selected comparison card.

import { batch } from 'kerfjs';

import { diffRows, REVEAL_EVENT } from '../components/diff/diff-window.ts';
import { cursorAt } from '../components/diff/line-cursor.ts';
import { effectiveLayout, type TextDiffState } from '../components/diff/text-diff.js';
import type { Definition } from '../components/review/definition-navigation.js';
import type { ReviewSourceState } from '../components/review/review-source.js';
import type { SelectedFilesState } from '../components/review/selected-files.js';
import { type GroupedDeclaration, requestOutline } from '../components/review/symbol-outline.ts';
import type { OutlineCards } from '../components/review/symbol-outline-dialog.js';

type Options = {
  root: HTMLElement;
  cardsId: string;
  source: ReviewSourceState;
  cards: SelectedFilesState;
  textDiff: TextDiffState;
  /** Opens one file at a declaration, as the one-file outline does. */
  reveal: (destination: Definition) => Promise<void>;
};

export function cardOutline({ root, cardsId, source, cards, textDiff, reveal }: Options): OutlineCards {
  function selected() {
    const active = source.activeSource.value;
    const targets = cards.targets();
    if (targets.length < 2) return undefined;
    if (active?.kind !== 'git') return [];
    return targets.map(({ index, file }) => ({
      source: active,
      index,
      path: file.path,
      previousPath: file.previous_path ?? undefined,
      status: file.status,
    }));
  }

  async function resolve({ file, symbol }: GroupedDeclaration): Promise<Definition | undefined> {
    const active = source.activeSource.peek();
    const target = cards.targets().find(({ index }) => index === file.index);
    if (active?.kind !== 'git' || target === undefined) return undefined;
    const shown = await cards.revealContent(target);
    if (shown === undefined) return undefined;
    if (shown.content.kind !== 'text') throw new Error('The comparison card could not be opened.');
    const result = await requestOutline(
      { source: active, index: target.index, path: target.file.path, revision: shown.content.revision },
      file.side,
      shown.abort,
    );
    if (shown.abort.aborted) return undefined;
    if (result.status !== 'found' || result.file.revision !== file.revision) {
      throw new Error('The source changed. Reopen Symbol Outline to read the current declarations.');
    }
    return { ...result.file, line: symbol.line };
  }

  /** Puts the line cursor on the declaration in its card and focuses it, once its row has rendered. */
  function focus(index: number, attempts = 4) {
    requestAnimationFrame(() => {
      const card = root.querySelector(`#${CSS.escape(cardsId)} [data-selected-file="${index}"]`);
      const cell = card?.querySelector<HTMLElement>('.diff-cell[data-cursor]');
      if (cell === null || cell === undefined) {
        if (attempts > 0) focus(index, attempts - 1);
        return;
      }
      cell.focus({ preventScroll: true });
      cell.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  function show(destination: Definition) {
    const target = cards.targets().find(({ index }) => index === destination.index);
    const content = target === undefined ? undefined : cards.content(target);
    if (target === undefined || content?.kind !== 'text' || content.revision !== destination.diff_revision) return;
    const blocks = content.hunks.map((hunk) => ({ kind: 'hunk' as const, hunk, header: true }));
    const at = cursorAt(diffRows(blocks, effectiveLayout(textDiff)), destination.side, destination.line);
    if (at === undefined) {
      // The card shows only the changed lines: a declaration outside them opens its file alone.
      const index = destination.index ?? undefined;
      batch(() => {
        source.fileSelection.value = { files: index === undefined ? [] : [index], anchor: index, active: index };
      });
      void reveal(destination);
      return;
    }
    // The declaration keeps a visible mark in its card, and the line cursor stands on it for the keyboard.
    batch(() => {
      cards.declaration.value = destination;
      textDiff.cursor.value = { path: target.file.path, side: at.side, line: at.line };
    });
    // A long card renders only the rows near the viewport, so it is asked for the declaration's row first.
    const diff = root.querySelector(
      `#${CSS.escape(cardsId)} [data-selected-file="${target.index}"] .text-diff[data-virtual]`,
    );
    diff?.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: at.row, bubbles: true }));
    focus(target.index);
  }

  return { selected, resolve, show };
}
