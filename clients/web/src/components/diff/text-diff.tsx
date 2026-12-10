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
  type DiffRow,
  diffRows,
  type DiffWindow,
  initialWindow,
  rowOfLine,
  VIRTUALIZE_AT,
} from './diff-window.js';
import { cursorEnds, type LineCursor } from './line-cursor.js';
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
  // GB2-SS93CC: a long diff renders the rows near the viewport between two spacers; `wireDiffWindow` (diff-window-wiring.ts) moves them.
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
      data-cursor-ends={comments ? JSON.stringify(cursorEnds(rows)) : undefined}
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
