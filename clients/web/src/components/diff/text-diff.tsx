import './text-diff.css';

import { deviceClass } from '@kerfjs/ui/device-class';
import { type SafeHtml, signal } from 'kerfjs';

import type { Definition } from '../review/definition-navigation.js';
import { ContextExpander } from './context-expander.js';
import { type ContextDirection, type DiffBlock, diffBlocks, type Expansion } from './context-expansion.js';
import { DiffCell } from './diff-cell.js';
import { type FindResult } from './diff-find.js';
import {
  clampWindow,
  covers,
  type DiffRow,
  diffRows,
  type DiffWindow,
  ESTIMATED_ROW_HEIGHT,
  initialWindow,
  pinRows,
  REVEAL_EVENT,
  type RowHeight,
  rowOfLine,
  rowTop,
  VIRTUALIZE_AT,
  visibleRows,
  widen,
  windowOf,
} from './diff-window.js';
import { type LineCursor } from './line-cursor.js';
import { type DiffLine, type TextHunk } from './text-diff-model.js';

const device = deviceClass();

/** `null` is automatic: side by side, except inline where one pane shows at a time (GB2-8T670B). */
export function createTextDiffState() {
  return {
    layout: signal<'split' | 'inline' | null>(null),
    wrap: signal(true),
    /** The rows a long diff renders, for the file it was measured on (GB2-SS93CC). */
    window: signal<(DiffWindow & { path: string }) | null>(null),
    /** The line the keyboard cursor stands on in a diff that takes comments (GB2-3M3676). */
    cursor: signal<LineCursor | null>(null),
  };
}

export type TextDiffState = ReturnType<typeof createTextDiffState>;

/** The layout in effect: the person's choice, or inline on a handset or portrait tablet and split otherwise. */
export function effectiveLayout(state: TextDiffState): 'split' | 'inline' {
  return state.layout.value ?? (device.value.compact ? 'inline' : 'split');
}
type RowContent = (before: number | null | undefined, after: number | null | undefined) => SafeHtml;

function range(start: number, count: number) {
  return count === 1 ? String(start) : `${start},${count}`;
}

export function TextDiff({
  hunks,
  path,
  state,
  comments = false,
  rowContent,
  symbols = false,
  definition,
  snapshot = false,
  context,
  find,
  virtualizeAt = VIRTUALIZE_AT,
}: {
  hunks: readonly TextHunk[];
  /** Unchanged-line controls and revealed lines; absent for a diff that cannot fetch more (HS2-DZ8ZR6). */
  context?: { id: string; total: number | null | undefined; expansion: Expansion };
  /** Marks the Find matches in the lines shown (HS2-30ZEFE). */
  find?: FindResult;
  path: string;
  state: TextDiffState;
  /** Lines open the comment editor on a click, and a line cursor reaches them from the keyboard (GB2-3M3676). */
  comments?: boolean;
  rowContent?: RowContent;
  symbols?: boolean;
  definition?: Definition;
  snapshot?: boolean;
  /** Past this many rows only the rows near the viewport render; a card lowers it (GB2-2N5PPJ). */
  virtualizeAt?: number;
}) {
  if (snapshot && definition !== undefined) {
    const lines = definition.text.split(/\r?\n/u);
    const terminated = definition.text.endsWith('\n');
    if (terminated) lines.pop();
    const start = Math.max(0, definition.line - 41);
    const excerpt = lines.slice(start, definition.line + 40);
    return (
      <div
        class="text-diff"
        data-layout="inline"
        data-snapshot=""
        data-wrap={String(state.wrap.value)}
        role="region"
        aria-label="Read-Only Source"
        tabindex={0}
        style={`--glassbox-diff-gutter: ${Math.max(4, String(start + excerpt.length).length + 1)}ch`}
      >
        <div class="text-diff__lines">
          <div class="text-diff__side">{definition.side === 'before' ? 'Before · Read Only' : 'After · Read Only'}</div>
          {excerpt.map((text, offset) => {
            const number = start + offset + 1;
            const line: DiffLine = {
              kind: 'context',
              before_line: definition.side === 'before' ? number : null,
              after_line: definition.side === 'after' ? number : null,
              text,
              ends_with_newline: terminated || number < lines.length,
            };
            return (
              <DiffCell
                line={line}
                side={definition.side}
                path={path}
                definition={definition}
                wrap={state.wrap.value}
                snapshot
              />
            );
          })}
        </div>
      </div>
    );
  }
  const layout = effectiveLayout(state);
  const lastLine = hunks.reduce(
    (largest, hunk) =>
      Math.max(largest, hunk.before_start + hunk.before_count - 1, hunk.after_start + hunk.after_count - 1),
    0,
  );
  const gutter = Math.max(4, String(Math.max(lastLine, context?.total ?? 0)).length + 1);
  const blocks: DiffBlock[] =
    context === undefined
      ? hunks.map((hunk) => ({ kind: 'hunk', hunk, header: true }))
      : diffBlocks(hunks, context.total, context.expansion);
  const rows = diffRows(blocks, layout);
  // GB2-SS93CC: a long diff renders the rows near the viewport between two spacers; `wireDiffWindow` moves them.
  const virtual = rows.length > virtualizeAt;
  const saved = state.window.value;
  const shown = virtual
    ? clampWindow(saved?.path === path ? saved : initialWindow(rows.length), rows.length)
    : { start: 0, end: rows.length, before: 0, after: 0 };
  const current = find?.matches[find.current];
  const findRow =
    virtual && current !== undefined
      ? current.after === null
        ? rowOfLine(rows, 'before', current.before ?? -1)
        : rowOfLine(rows, 'after', current.after)
      : -1;
  const definitionRow = virtual && definition !== undefined ? rowOfLine(rows, definition.side, definition.line) : -1;
  const savedCursor = state.cursor.value;
  const cursor = comments && savedCursor?.path === path ? savedCursor : null;
  const holdsCursor = (line: DiffLine | undefined, side: 'before' | 'after' | 'both') => {
    if (cursor === null || line === undefined) return false;
    const number = cursor.side === 'before' ? line.before_line : line.after_line;
    if (number !== cursor.line) return false;
    if (side !== 'both') return side === cursor.side;
    // Inline shows a context line once; it stands for its after side, and a removed line for its before side.
    return cursor.side === (line.kind === 'removed' ? 'before' : 'after');
  };
  // Whether the cursor line is among the rendered rows; until it is, the diff itself is the Tab stop.
  const shownCursor = { found: false };
  const cell = (line: DiffLine | undefined, side: 'before' | 'after' | 'both', row?: number) => {
    const here = holdsCursor(line, side);
    if (here) shownCursor.found = true;
    return (
      <DiffCell
        wrap={state.wrap.value}
        line={line}
        side={side}
        path={path}
        cursor={here}
        commentable={comments}
        symbols={symbols}
        definition={definition}
        find={find}
        row={row}
      />
    );
  };
  const renderRow = (row: DiffRow, index: number) => {
    switch (row.kind) {
      case 'range':
        return (
          <div class="text-diff__range" data-diff-row={index}>
            {`@@ -${range(row.hunk.before_start, row.hunk.before_count)} +${range(row.hunk.after_start, row.hunk.after_count)} @@`}
          </div>
        );
      case 'expand': {
        const { expansion } = context ?? {};
        return (
          <ContextExpander
            id={context?.id ?? ''}
            gap={row.block.gap}
            hidden={row.block.hidden}
            pending={expansion?.pending === row.block.gap.index}
            error={expansion?.error?.gap === row.block.gap.index ? expansion.error.message : null}
          />
        );
      }
      case 'split':
        return (
          <>
            {cell(row.before, 'before', index)}
            {cell(row.after, 'after')}
            {rowContent?.(row.before?.before_line, row.after?.after_line)}
          </>
        );
      case 'inline':
        return (
          <>
            {cell(row.line, 'both', index)}
            {rowContent?.(row.line.before_line, row.line.after_line)}
          </>
        );
    }
  };
  const rendered = rows.slice(shown.start, shown.end).map((row, offset) => renderRow(row, shown.start + offset));
  return (
    <div
      class="text-diff"
      style={`--glassbox-diff-gutter: ${gutter}ch`}
      data-line-cursor={comments ? path : undefined}
      data-layout={layout}
      data-wrap={String(state.wrap.value)}
      data-path={virtual ? path : undefined}
      data-virtual={virtual ? String(rows.length) : undefined}
      data-find-row={findRow < 0 ? undefined : String(findRow)}
      data-definition-row={definitionRow < 0 ? undefined : String(definitionRow)}
      role="region"
      aria-label="Text Diff"
      tabindex={shownCursor.found ? -1 : 0}
    >
      <div class="text-diff__lines">
        {layout === 'split' ? (
          <>
            <div class="text-diff__side">Before</div>
            <div class="text-diff__side">After</div>
          </>
        ) : null}
        {virtual ? (
          <div
            class="text-diff__spacer"
            data-diff-spacer="before"
            aria-hidden="true"
            style={`block-size: ${shown.before}px`}
          />
        ) : null}
        {rendered}
        {virtual ? (
          <div
            class="text-diff__spacer"
            data-diff-spacer="after"
            aria-hidden="true"
            style={`block-size: ${shown.after}px`}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Routes the unchanged-line controls (`<id>:<gap>:<direction>`) to `expand` (HS2-DZ8ZR6). */
export function wireContextExpander(
  root: HTMLElement,
  id: string,
  expand: (gap: number, direction: ContextDirection) => void,
) {
  const controller = new AbortController();
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLElement>('button[data-action]')?.dataset.action;
      const [prefix, gap, direction] = action?.split(':') ?? [];
      if (prefix !== id || (direction !== 'above' && direction !== 'below' && direction !== 'all')) return;
      expand(Number(gap), direction);
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}

/** Which long diff one window wiring keeps, and the element that scrolls it (GB2-2N5PPJ). */
export type DiffWindowOptions = {
  /** The diff, when it renders a window; by default the first long diff under `root`. */
  select?: () => HTMLElement | null;
  /** The element whose viewport the rows follow; by default the diff itself, which then scrolls on its own. */
  scroller?: (diff: HTMLElement) => HTMLElement | null;
};

/**
 * GB2-SS93CC: keeps a long diff's rendered rows on the viewport. It measures each row once it renders, moves the
 * window when scrolling or resizing leaves it, keeps the first visible row in place when the rows change, and
 * renders a row on request (`REVEAL_EVENT`) for Find or a definition. Without options `root` must hold one such
 * diff; a multi-file card names its own diff and follows the pane that scrolls the cards (GB2-2N5PPJ).
 */
export function wireDiffWindow(root: HTMLElement, state: TextDiffState, options: DiffWindowOptions = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const measured = new Map<number, number>();
  let measuredKey: string | undefined;
  let estimate = ESTIMATED_ROW_HEIGHT;
  let frame = 0;
  let observed: HTMLElement | null = null;
  const height: RowHeight = (row) => measured.get(row) ?? estimate;
  const resizes = new ResizeObserver(() => {
    schedule();
  });
  const diff = options.select ?? (() => root.querySelector<HTMLElement>('.text-diff[data-virtual]'));
  const port = (element: HTMLElement) => options.scroller?.(element) ?? element;
  let observedPort: HTMLElement | null = null;
  // GB2-CZRG57: the row a pointer selection started on, while the pointer is down.
  let dragRow: number | undefined;
  /** The row holding `node`: the nearest row start at or before its child of the line grid. */
  const rowOf = (element: HTMLElement, node: Node | null) => {
    const lines = element.querySelector('.text-diff__lines');
    let child = node instanceof Element ? node : (node?.parentElement ?? null);
    while (child !== null && child.parentElement !== lines) child = child.parentElement;
    while (child instanceof HTMLElement && child.dataset.diffRow === undefined) child = child.previousElementSibling;
    return child instanceof HTMLElement ? Number(child.dataset.diffRow) : undefined;
  };
  /** The rows a pointer drag, a standing text selection or the focused line cursor covers, to keep them rendered. */
  const selectedRows = (element: HTMLElement) => {
    if (dragRow !== undefined) return { start: dragRow, end: dragRow + 1 };
    // GB2-3M3676: scrolling away from the focused cursor line must not unmount it and drop focus.
    const focused = document.activeElement;
    const cursor =
      focused instanceof HTMLElement && focused.dataset.cursor !== undefined && element.contains(focused)
        ? rowOf(element, focused)
        : undefined;
    const selection = document.getSelection();
    const selected = selection !== null && !selection.isCollapsed;
    const anchor =
      selected && element.contains(selection.anchorNode) ? rowOf(element, selection.anchorNode) : undefined;
    const focus = selected && element.contains(selection.focusNode) ? rowOf(element, selection.focusNode) : undefined;
    const rows = [anchor, focus, cursor].filter((row) => row !== undefined);
    return rows.length === 0 ? null : { start: Math.min(...rows), end: Math.max(...rows) + 1 };
  };
  /** How far the top of the rows sits below the top of the viewport that scrolls them. */
  const rowsOffset = (element: HTMLElement, viewport: HTMLElement) => {
    const spacer = element.querySelector('[data-diff-spacer="before"]');
    const top = viewport.getBoundingClientRect().top;
    if (spacer === null) return element.getBoundingClientRect().top - top;
    return spacer.getBoundingClientRect().top - top;
  };

  /** Records each rendered row's height: from its first cell to the next row's, or to the closing spacer. */
  function measure(element: HTMLElement) {
    const count = Number(element.dataset.virtual);
    const key = [element.dataset.path, element.dataset.layout, element.dataset.wrap, count].join('|');
    if (key !== measuredKey) {
      measured.clear();
      estimate = ESTIMATED_ROW_HEIGHT;
      measuredKey = key;
    }
    const cells = Array.from(element.querySelectorAll<HTMLElement>('[data-diff-row]'));
    const end = element.querySelector('[data-diff-spacer="after"]')?.getBoundingClientRect().top;
    let shortest = Infinity;
    cells.forEach((cell, index) => {
      const top = cell.getBoundingClientRect().top;
      const next = index + 1 < cells.length ? cells[index + 1]?.getBoundingClientRect().top : end;
      if (next === undefined || next <= top) return;
      measured.set(Number(cell.dataset.diffRow), next - top);
      if (cell.classList.contains('diff-cell')) shortest = Math.min(shortest, next - top);
    });
    if (Number.isFinite(shortest)) estimate = shortest;
    return count;
  }

  /** Renders `next`, then scrolls so the row that was at the top of the viewport stays where it was. */
  function move(element: HTMLElement, next: DiffWindow, path: string) {
    const scroller = port(element);
    const viewport = scroller.getBoundingClientRect();
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-diff-row]')).find((cell) => {
      const box = cell.getBoundingClientRect();
      return box.bottom > viewport.top && box.top < viewport.bottom;
    });
    const anchorRow = anchor?.dataset.diffRow;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const top = scroller.scrollTop;
    state.window.value = { ...next, path };
    // The spacers keep the content's height, but WebKit clamps the scroll position while the rows are swapped.
    const rendered = diff();
    const renderedPort = rendered === null ? null : port(rendered);
    if (renderedPort !== null && Math.abs(renderedPort.scrollTop - top) >= 1) renderedPort.scrollTop = top;
    requestAnimationFrame(() => {
      const current = diff();
      if (current === null || anchorRow === undefined || anchorTop === undefined) return;
      const target = current.querySelector<HTMLElement>(`[data-diff-row="${anchorRow}"]`);
      if (target !== null) port(current).scrollTop += target.getBoundingClientRect().top - anchorTop;
      schedule();
    });
  }

  function update() {
    frame = 0;
    const element = diff();
    if (element !== observed) {
      if (observed !== null) resizes.unobserve(observed);
      if (element !== null) resizes.observe(element);
      observed = element;
    }
    const scroller = element === null ? null : port(element);
    if (scroller !== observedPort) {
      if (observedPort !== null && observedPort !== observed) resizes.unobserve(observedPort);
      if (scroller !== null && scroller !== element) resizes.observe(scroller);
      observedPort = scroller;
    }
    if (element === null || scroller === null) return;
    const count = measure(element);
    const path = element.dataset.path ?? '';
    const saved = state.window.peek();
    const shown = saved?.path === path ? clampWindow(saved, count) : initialWindow(count);
    const visible = pinRows(
      visibleRows(-rowsOffset(element, scroller), scroller.clientHeight, count, height),
      selectedRows(element),
    );
    if (saved?.path === path && covers(shown, visible)) {
      // The rendered rows still cover the viewport; only the spacers change, once rows have been measured.
      const spacers = windowOf(shown.start, shown.end, count, height);
      if (Math.abs(spacers.before - shown.before) >= 1 || Math.abs(spacers.after - shown.after) >= 1) {
        state.window.value = { ...shown, ...spacers, path };
      }
      return;
    }
    move(element, widen(visible, Math.max(40, Math.ceil(scroller.clientHeight / estimate)), count, height), path);
  }

  function schedule() {
    if (frame === 0) frame = requestAnimationFrame(update);
  }

  root.addEventListener(
    'scroll',
    (event) => {
      const element = diff();
      if (element !== null && event.target instanceof HTMLElement && event.target === port(element)) schedule();
    },
    { capture: true, passive: true, signal },
  );
  root.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const element = event.target.closest<HTMLElement>('.text-diff[data-virtual]');
      dragRow = element === null || element !== diff() ? undefined : rowOf(element, event.target);
    },
    { signal },
  );
  const endDrag = () => {
    if (dragRow === undefined) return;
    dragRow = undefined;
    schedule();
  };
  document.addEventListener('pointerup', endDrag, { signal });
  document.addEventListener('pointercancel', endDrag, { signal });
  document.addEventListener(
    'selectionchange',
    () => {
      if (diff() !== null) schedule();
    },
    { signal },
  );
  root.addEventListener(
    REVEAL_EVENT,
    (event) => {
      const element = event.target;
      if (!(event instanceof CustomEvent) || !(element instanceof HTMLElement) || element !== diff()) return;
      const row = Number(event.detail);
      const count = measure(element);
      if (!Number.isInteger(row) || row < 0 || row >= count) return;
      const scroller = port(element);
      const rows = Math.ceil(scroller.clientHeight / estimate);
      const offset = rowsOffset(element, scroller);
      state.window.value = {
        ...widen({ start: row, end: row + 1 }, Math.max(40, rows), count, height),
        path: element.dataset.path ?? '',
      };
      scroller.scrollTop += offset + rowTop(row, height) - scroller.clientHeight / 3;
      schedule();
    },
    { signal },
  );
  const mutations = new MutationObserver(schedule);
  mutations.observe(root, { childList: true, subtree: true });
  schedule();
  return () => {
    controller.abort();
    mutations.disconnect();
    resizes.disconnect();
    if (frame !== 0) cancelAnimationFrame(frame);
  };
}
