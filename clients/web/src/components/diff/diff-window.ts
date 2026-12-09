import type { DiffBlock } from './context-expansion.js';
import { type DiffLine, splitLines } from './text-diff-model.ts';

/**
 * GB2-SS93CC: a long diff renders only the rows near the viewport. Building every row of a 20,000-line diff
 * blocked the main thread for about 4 s (`docs/benchmarks/2026-12-09-long-diff-rendering.md`).
 */

/** Diffs with more rows than this render a window of rows; shorter ones render in full. */
export const VIRTUALIZE_AT = 1000;
/** Rows rendered before the first measurement: comfortably more than a tall viewport holds. */
export const INITIAL_ROWS = 120;
/** The row height assumed until one is measured: one unwrapped code line. */
export const ESTIMATED_ROW_HEIGHT = 28;
/** The event that asks a virtualized diff to render and scroll to one row. */
export const REVEAL_EVENT = 'glassbox:diff-reveal';

/** One grid row of a diff: a hunk header, an unchanged-line control, or a line (one per side when split). */
export type DiffRow =
  | { kind: 'range'; hunk: Extract<DiffBlock, { kind: 'hunk' }>['hunk'] }
  | { kind: 'expand'; block: Extract<DiffBlock, { kind: 'expand' }> }
  | { kind: 'split'; before: DiffLine | undefined; after: DiffLine | undefined }
  | { kind: 'inline'; line: DiffLine };

export function diffRows(blocks: readonly DiffBlock[], layout: 'split' | 'inline'): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const block of blocks) {
    if (block.kind === 'expand') {
      rows.push({ kind: 'expand', block });
      continue;
    }
    if (block.kind === 'hunk' && block.header) rows.push({ kind: 'range', hunk: block.hunk });
    const lines = block.kind === 'hunk' ? block.hunk.lines : block.lines;
    if (layout === 'split') {
      for (const { before, after } of splitLines(lines)) rows.push({ kind: 'split', before, after });
    } else {
      for (const line of lines) rows.push({ kind: 'inline', line });
    }
  }
  return rows;
}

/** The rendered rows, `[start, end)`, and the heights of the spacers standing in for the rest. */
export type DiffWindow = { start: number; end: number; before: number; after: number };

/** A row's height: measured once it has rendered, estimated until then. */
export type RowHeight = (row: number) => number;

/** The window spanning `[start, end)` with spacers summing the other rows' heights. */
export function windowOf(start: number, end: number, count: number, height: RowHeight): DiffWindow {
  let before = 0;
  let after = 0;
  for (let row = 0; row < start; row++) before += height(row);
  for (let row = end; row < count; row++) after += height(row);
  return { start, end, before, after };
}

/** The first window of a diff, before anything is measured. */
export function initialWindow(count: number): DiffWindow {
  return windowOf(0, Math.min(count, INITIAL_ROWS), count, () => ESTIMATED_ROW_HEIGHT);
}

/** A window that still fits the diff, or the first window when the diff has since shrunk below it. */
export function clampWindow(window: DiffWindow, count: number): DiffWindow {
  return window.end <= count && window.start < window.end ? window : initialWindow(count);
}

/** The rows that intersect `[top, top + viewport)` of the rows' own coordinates. */
export function visibleRows(top: number, viewport: number, count: number, height: RowHeight) {
  let y = 0;
  let start = count;
  for (let row = 0; row < count; row++) {
    const bottom = y + height(row);
    if (bottom > top) {
      start = row;
      break;
    }
    y = bottom;
  }
  let end = start;
  while (end < count && y < top + viewport) {
    y += height(end);
    end++;
  }
  return { start, end };
}

/** Whether `window` already renders every row of `visible`, so the diff need not render again. */
export function covers(window: Pick<DiffWindow, 'start' | 'end'>, visible: { start: number; end: number }) {
  return window.start <= visible.start && window.end >= visible.end;
}

/** The window rendering `visible` plus `overscan` rows on each side. */
export function widen(visible: { start: number; end: number }, overscan: number, count: number, height: RowHeight) {
  return windowOf(Math.max(0, visible.start - overscan), Math.min(count, visible.end + overscan), count, height);
}

/** The most rows a selection keeps rendered, so selecting a whole long diff cannot rebuild it all (GB2-CZRG57). */
export const SELECTION_ROWS = 1500;

/**
 * GB2-CZRG57: the rows to render so a text selection survives scrolling: the visible rows joined with the selected
 * ones. Past `cap` rows the selection cannot be kept without rebuilding much of the diff, so only the visible rows
 * render and the browser drops the selection, as it would for a row removed from the page.
 */
export function pinRows(
  visible: { start: number; end: number },
  selected: { start: number; end: number } | null,
  cap = SELECTION_ROWS,
) {
  if (selected === null) return visible;
  const start = Math.min(visible.start, selected.start);
  const end = Math.max(visible.end, selected.end);
  return end - start <= cap ? { start, end } : visible;
}

/** The top of one row in the rows' own coordinates. */
export function rowTop(row: number, height: RowHeight) {
  let y = 0;
  for (let index = 0; index < row; index++) y += height(index);
  return y;
}

/** The row showing one side's line, or -1 when it is not in the diff. */
export function rowOfLine(rows: readonly DiffRow[], side: 'before' | 'after', number: number) {
  const key = side === 'before' ? 'before_line' : 'after_line';
  return rows.findIndex((row) => {
    if (row.kind === 'split') return row.before?.[key] === number || row.after?.[key] === number;
    return row.kind === 'inline' && row.line[key] === number;
  });
}

/** Asks a long diff to render and scroll to its Find match or definition row; `false` when it has none. */
export function revealDiffRow(diff: Element | null, attribute: 'findRow' | 'definitionRow') {
  if (!(diff instanceof HTMLElement)) return false;
  const value = diff.dataset[attribute];
  if (value === undefined || diff.dataset.virtual === undefined) return false;
  diff.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: Number(value), bubbles: true }));
  return true;
}
