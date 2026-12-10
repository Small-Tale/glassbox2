// GB2-3M3676: a diff that takes comments has a line cursor in place of a gutter button. A plain click on a line, or
// Enter on the cursor line, asks to comment on it; arrow keys, Home and End (GB2-TXVC77) move the cursor, which is
// the diff's one Tab stop.

import { type DiffRow, REVEAL_EVENT, rowOfLine } from './diff-window.ts';
import type { TextDiffState } from './text-diff.js';

/** Dispatched from a commentable diff, bubbling, with the line to comment on as `detail`. */
export const LINE_COMMENT_EVENT = 'glassbox-line-comment';

export type LineSide = 'before' | 'after';
export type LineCursor = { path: string; side: LineSide; line: number };
export type LineCommentDetail = { side: LineSide; line: number };
/** The line to comment on and the path of the diff it is in, which a multi-file card names (GB2-N7C83S). */
export type LineCommentEvent = LineCommentDetail & { path?: string };

/** A line the cursor can stand on, with the row that shows it. */
export type CursorEnd = { row: number; side: LineSide; line: number };
/** The first and last cursor line on each side of a Side by Side diff, and in reading order (`any`) Inline. */
export type CursorEnds = Partial<Record<LineSide | 'any', { first: CursorEnd; last: CursorEnd }>>;

/**
 * GB2-TXVC77: where Home and End take the cursor. A long diff renders only the rows near the viewport, so these come
 * from the row model rather than the rendered cells. An Inline line stands for its side as `lineOf` decides it.
 */
export function cursorEnds(rows: readonly DiffRow[]): CursorEnds {
  const ends: CursorEnds = {};
  const note = (scope: LineSide | 'any', end: CursorEnd) => {
    const found = ends[scope];
    if (found === undefined) ends[scope] = { first: end, last: end };
    else found.last = end;
  };
  rows.forEach((row, index) => {
    if (row.kind === 'split') {
      const before = row.before?.before_line ?? null;
      const after = row.after?.after_line ?? null;
      if (before !== null) note('before', { row: index, side: 'before', line: before });
      if (after !== null) note('after', { row: index, side: 'after', line: after });
    } else if (row.kind === 'inline') {
      const side: LineSide = row.line.kind === 'removed' || row.line.after_line === null ? 'before' : 'after';
      const line = side === 'before' ? row.line.before_line : row.line.after_line;
      if (line !== null) note('any', { row: index, side, line });
    }
  });
  return ends;
}

/**
 * GB2-T8EFA6: where the cursor stands to show `line` on `side`, or `undefined` when no row shows it. Inline shows an
 * unchanged line once, as its after side, so a before-side line there takes the cursor's after-side number.
 */
export function cursorAt(rows: readonly DiffRow[], side: LineSide, line: number): CursorEnd | undefined {
  const row = rowOfLine(rows, side, line);
  const found = rows[row];
  if (found?.kind === 'split') return { row, side, line };
  if (found?.kind !== 'inline') return undefined;
  const own: LineSide = found.line.kind === 'removed' || found.line.after_line === null ? 'before' : 'after';
  const number = own === 'before' ? found.line.before_line : found.line.after_line;
  return number === null ? undefined : { row, side: own, line: number };
}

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

  const comment = (diff: HTMLElement, line: LineCommentDetail) => {
    const detail: LineCommentEvent = { ...line, path: diff.dataset.lineCursor };
    diff.dispatchEvent(new CustomEvent<LineCommentEvent>(LINE_COMMENT_EVENT, { bubbles: true, detail }));
  };
  const focusCursor = (diff: HTMLElement) => {
    const move = () => {
      // A re-rendered diff is found again by its path, so the cursor stays in its own card (GB2-N7C83S).
      const path = diff.dataset.lineCursor ?? '';
      const current = diff.isConnected
        ? diff
        : root.querySelector<HTMLElement>(`${COMMENTABLE}[data-line-cursor="${CSS.escape(path)}"]`);
      const cell = current?.querySelector<HTMLElement>('.diff-cell[data-cursor]');
      const focused = document.activeElement;
      // Focus that moved elsewhere in the meantime, such as with Tab, stays where it went.
      const free = focused === null || focused === document.body || current?.contains(focused) === true;
      if (cell === null || cell === undefined || cell === focused || !free) return;
      cell.focus({ preventScroll: true });
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    // The old cursor cell leaves the Tab order as the cursor moves, which drops focus. Focus the new cell at once,
    // so a key pressed straight after is not lost (GB2-N7C83S); a row the long-diff window has yet to render is
    // focused on the next frame.
    move();
    requestAnimationFrame(move);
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
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const ends = diff.dataset.cursorEnds === undefined ? {} : (JSON.parse(diff.dataset.cursorEnds) as CursorEnds);
        const end = ends[split ? line.side : 'any']?.[event.key === 'Home' ? 'first' : 'last'];
        const path = diff.dataset.lineCursor;
        if (end === undefined || path === undefined || (end.side === line.side && end.line === line.line)) return;
        state.cursor.value = { path, side: end.side, line: end.line };
        // A long diff may not render that row yet: ask its window for it, then focus it once it renders.
        if (diff.dataset.virtual !== undefined) {
          diff.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: end.row, bubbles: true }));
        }
        focusCursor(diff);
        return;
      }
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
