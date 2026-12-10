// GB2-T8EFA6: Symbol Outline across the multi-file comparison cards. The outline lists every loaded card's
// declarations; a chosen one is shown in its card when a row there shows its line, and otherwise opens alone.

import { batch } from 'kerfjs';

import { diffRows, REVEAL_EVENT } from '../components/diff/diff-window.ts';
import { cursorAt } from '../components/diff/line-cursor.ts';
import { effectiveLayout, type TextDiffState } from '../components/diff/text-diff.js';
import type { Definition } from '../components/review/definition-navigation.js';
import type { ReviewSourceState } from '../components/review/review-source.js';
import type { SelectedFilesState } from '../components/review/selected-files.js';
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
    return targets.flatMap(({ index, file }) => {
      const content = cards.content({ index, file });
      return content.kind === 'text'
        ? [{ source: active, index, path: file.path, revision: content.revision, status: file.status }]
        : [];
    });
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
    const blocks =
      content?.kind === 'text' ? content.hunks.map((hunk) => ({ kind: 'hunk' as const, hunk, header: true })) : [];
    const at = cursorAt(diffRows(blocks, effectiveLayout(textDiff)), destination.side, destination.line);
    if (target === undefined || at === undefined) {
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

  return { selected, show };
}
