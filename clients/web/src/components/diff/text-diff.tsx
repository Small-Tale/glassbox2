import './text-diff.css';

import { deviceClass } from '@kerfjs/ui/device-class';
import { type SafeHtml, signal } from 'kerfjs';

import type { Definition } from '../review/definition-navigation.js';
import { ContextExpander } from './context-expander.js';
import { type ContextDirection, type DiffBlock, diffBlocks, type Expansion } from './context-expansion.js';
import { DiffCell, type LineControl } from './diff-cell.js';
import { type FindResult } from './diff-find.js';
import { type DiffLine, splitLines, type TextHunk } from './text-diff-model.js';

const device = deviceClass();

/** `null` is automatic: side by side, except inline where one pane shows at a time (GB2-8T670B). */
export function createTextDiffState() {
  return {
    layout: signal<'split' | 'inline' | null>(null),
    wrap: signal(true),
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
  lineControl,
  rowContent,
  symbols = false,
  definition,
  snapshot = false,
  context,
  find,
}: {
  hunks: readonly TextHunk[];
  /** Unchanged-line controls and revealed lines; absent for a diff that cannot fetch more (HS2-DZ8ZR6). */
  context?: { id: string; total: number | null | undefined; expansion: Expansion };
  /** Marks the Find matches in the lines shown (HS2-30ZEFE). */
  find?: FindResult;
  path: string;
  state: TextDiffState;
  lineControl?: LineControl;
  rowContent?: RowContent;
  symbols?: boolean;
  definition?: Definition;
  snapshot?: boolean;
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
  return (
    <div
      class="text-diff"
      style={`--glassbox-diff-gutter: ${gutter}ch`}
      data-layout={layout}
      data-wrap={String(state.wrap.value)}
      role="region"
      aria-label="Text Diff"
      tabindex={0}
    >
      <div class="text-diff__lines">
        {layout === 'split' ? (
          <>
            <div class="text-diff__side">Before</div>
            <div class="text-diff__side">After</div>
          </>
        ) : null}
        {blocks.map((block) => {
          if (block.kind === 'expand') {
            const { expansion } = context ?? {};
            return (
              <ContextExpander
                id={context?.id ?? ''}
                gap={block.gap}
                hidden={block.hidden}
                pending={expansion?.pending === block.gap.index}
                error={expansion?.error?.gap === block.gap.index ? expansion.error.message : null}
              />
            );
          }
          const lines = block.kind === 'hunk' ? block.hunk.lines : block.lines;
          return (
            <>
              {block.kind === 'hunk' && block.header ? (
                <div class="text-diff__range">{`@@ -${range(block.hunk.before_start, block.hunk.before_count)} +${range(block.hunk.after_start, block.hunk.after_count)} @@`}</div>
              ) : null}
              {layout === 'split'
                ? splitLines(lines).map(({ before, after }) => (
                    <>
                      <DiffCell
                        wrap={state.wrap.value}
                        line={before}
                        side="before"
                        path={path}
                        lineControl={lineControl}
                        symbols={symbols}
                        definition={definition}
                        find={find}
                      />
                      <DiffCell
                        wrap={state.wrap.value}
                        line={after}
                        side="after"
                        path={path}
                        lineControl={lineControl}
                        symbols={symbols}
                        definition={definition}
                        find={find}
                      />
                      {rowContent?.(before?.before_line, after?.after_line)}
                    </>
                  ))
                : lines.map((line) => (
                    <>
                      <DiffCell
                        wrap={state.wrap.value}
                        line={line}
                        side="both"
                        path={path}
                        lineControl={lineControl}
                        symbols={symbols}
                        definition={definition}
                        find={find}
                      />
                      {rowContent?.(line.before_line, line.after_line)}
                    </>
                  ))}
            </>
          );
        })}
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
