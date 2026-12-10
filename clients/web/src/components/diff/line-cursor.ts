// GB2-3M3676: a diff that takes comments has a line cursor in place of a gutter button. A plain click on a line, or
// Enter on the cursor line, asks to comment on it; arrow keys move the cursor, which is the diff's one Tab stop.

import type { TextDiffState } from './text-diff.js';

/** Dispatched from a commentable diff, bubbling, with the line to comment on as `detail`. */
export const LINE_COMMENT_EVENT = 'glassbox-line-comment';

export type LineSide = 'before' | 'after';
export type LineCursor = { path: string; side: LineSide; line: number };
export type LineCommentDetail = { side: LineSide; line: number };

/** How far a press may travel and still count as a click rather than a drag. */
export const CLICK_SLOP = 4;

/**
 * The line a diff cell stands for. A Side by Side cell is its own side. An Inline cell is the before side for a
 * removed line and the after side otherwise.
 */
export function lineOf(dataset: {
  side?: string | undefined;
  change?: string | undefined;
  beforeLine?: string | undefined;
  afterLine?: string | undefined;
}): LineCommentDetail | undefined {
  const side: LineSide | undefined =
    dataset.side === 'before' || dataset.side === 'after'
      ? dataset.side
      : dataset.side === 'both'
        ? dataset.change === 'removed' || dataset.afterLine === undefined
          ? 'before'
          : 'after'
        : undefined;
  const value = side === 'before' ? dataset.beforeLine : side === 'after' ? dataset.afterLine : undefined;
  if (side === undefined || value === undefined) return undefined;
  const line = Number(value);
  return Number.isInteger(line) && line > 0 ? { side, line } : undefined;
}

/**
 * Whether a click on a line asks to comment on it: a single plain primary click that stayed put, did not start
 * while text was selected (a click that clears a selection) and did not end with text selected (a drag).
 */
export function isCommentClick(click: {
  button: number;
  detail: number;
  modified: boolean;
  moved: number;
  selectedAtPress: boolean;
  selectedNow: boolean;
}) {
  return (
    click.button === 0 &&
    click.detail <= 1 &&
    !click.modified &&
    click.moved <= CLICK_SLOP &&
    !click.selectedAtPress &&
    !click.selectedNow
  );
}

const COMMENTABLE = '.text-diff[data-line-cursor]';
const LINES = '.diff-cell[data-before-line], .diff-cell[data-after-line]';

function hasSelection() {
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed;
}

/** The cells a cursor on `side` can stand on, in reading order. */
function cellsOn(diff: HTMLElement, side: LineSide) {
  return Array.from(diff.querySelectorAll<HTMLElement>(LINES)).filter((cell) => lineOf(cell.dataset)?.side === side);
}

/**
 * Wires every commentable diff under `root`: clicks and keys move `state.cursor`, and a click or Enter dispatches
 * `LINE_COMMENT_EVENT`. Focus follows the cursor; the long-diff window keeps the focused row rendered.
 */
export function wireLineCursor(root: HTMLElement, state: TextDiffState) {
  const controller = new AbortController();
  const { signal } = controller;
  let press: { x: number; y: number; selected: boolean } | undefined;
  // Focus that a pointer press gives the diff is not keyboard focus; the click places the cursor instead.
  let pointing = false;
  const release = () => {
    pointing = false;
  };
  document.addEventListener('pointerup', release, { signal });
  document.addEventListener('pointercancel', release, { signal });

  const comment = (diff: HTMLElement, detail: LineCommentDetail) => {
    diff.dispatchEvent(new CustomEvent<LineCommentDetail>(LINE_COMMENT_EVENT, { bubbles: true, detail }));
  };
  const focusCursor = (diff: HTMLElement) => {
    requestAnimationFrame(() => {
      const current = diff.isConnected ? diff : root.querySelector<HTMLElement>(COMMENTABLE);
      const cell = current?.querySelector<HTMLElement>('.diff-cell[data-cursor]');
      if (cell === null || cell === undefined) return;
      cell.focus({ preventScroll: true });
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  };
  const place = (diff: HTMLElement, cell: HTMLElement, focus: boolean) => {
    const line = lineOf(cell.dataset);
    const path = diff.dataset.lineCursor;
    if (line === undefined || path === undefined) return undefined;
    state.cursor.value = { path, ...line };
    if (focus) focusCursor(diff);
    return line;
  };

  root.addEventListener(
    'pointerdown',
    (event) => {
      if (!(event.target instanceof Element) || event.target.closest(COMMENTABLE) === null) return;
      pointing = true;
      press = { x: event.clientX, y: event.clientY, selected: hasSelection() };
    },
    { signal },
  );
  root.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      const started = press;
      press = undefined;
      if (!(target instanceof Element) || target.closest('a, button, input, textarea, select') !== null) return;
      const diff = target.closest<HTMLElement>(COMMENTABLE);
      const cell = target.closest<HTMLElement>(LINES);
      if (diff === null || cell === null || !diff.contains(cell)) return;
      const ok = isCommentClick({
        button: event.button,
        detail: event.detail,
        modified: event.metaKey || event.ctrlKey || event.altKey || event.shiftKey,
        moved: started === undefined ? 0 : Math.hypot(event.clientX - started.x, event.clientY - started.y),
        selectedAtPress: started?.selected ?? false,
        selectedNow: hasSelection(),
      });
      if (!ok) return;
      const line = place(diff, cell, false);
      if (line !== undefined) comment(diff, line);
    },
    { signal },
  );
  root.addEventListener(
    'focusin',
    (event) => {
      const diff = event.target;
      // Focus on a diff without a rendered cursor, other than from a press, puts the cursor on the first line in view.
      if (pointing || !(diff instanceof HTMLElement) || !diff.matches(COMMENTABLE)) return;
      const top = diff.getBoundingClientRect().top;
      const lines = Array.from(diff.querySelectorAll<HTMLElement>(LINES));
      const first = lines.find((cell) => cell.getBoundingClientRect().bottom > top) ?? lines[0];
      if (first !== undefined) place(diff, first, true);
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (event) => {
      const cell = event.target;
      if (!(cell instanceof HTMLElement) || cell.dataset.cursor === undefined) return;
      const diff = cell.closest<HTMLElement>(COMMENTABLE);
      const line = lineOf(cell.dataset);
      if (diff === null || line === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        comment(diff, line);
        return;
      }
      const split = diff.dataset.layout === 'split';
      let next: HTMLElement | undefined;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const cells = split ? cellsOn(diff, line.side) : Array.from(diff.querySelectorAll<HTMLElement>(LINES));
        next = cells[cells.indexOf(cell) + (event.key === 'ArrowDown' ? 1 : -1)];
      } else if (split && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const side: LineSide = event.key === 'ArrowLeft' ? 'before' : 'after';
        if (side === line.side) return;
        const partner = side === 'after' ? cell.nextElementSibling : cell.previousElementSibling;
        if (partner instanceof HTMLElement && lineOf(partner.dataset)?.side === side) {
          next = partner;
        } else {
          // The row is blank on that side: take the nearest line there, below first.
          const cells = cellsOn(diff, side);
          const below = cells.find((other) => cell.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
          next = below ?? cells.at(-1);
        }
      } else {
        return;
      }
      event.preventDefault();
      if (next !== undefined) place(diff, next, true);
    },
    { signal },
  );
  return () => {
    controller.abort();
  };
}
