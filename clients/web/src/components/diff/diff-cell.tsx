import './diff-cell.css';

import type { Definition } from '../review/definition-navigation.js';
import { type FindResult, lineRanges, markTokens } from './diff-find.js';
import { lineOf } from './line-cursor.js';
import { type DiffLine, syntaxTokens } from './text-diff-model.js';

export function DiffCell({
  line,
  side,
  path,
  cursor = false,
  commentable = false,
  symbols = false,
  definition,
  find,
  wrap = true,
  snapshot = false,
  row,
}: {
  /** The diff row this cell starts, which a long diff uses to keep its place (GB2-SS93CC). */
  row?: number | undefined;
  line?: DiffLine;
  wrap?: boolean;
  snapshot?: boolean;
  find?: FindResult;
  /** GB2-3M3676: this line holds the diff's line cursor, its one Tab stop for commenting. */
  cursor?: boolean;
  /** A plain click on this line opens the comment editor. */
  commentable?: boolean;
  side: 'before' | 'after' | 'both';
  path: string;
  symbols?: boolean;
  definition?: Definition;
}) {
  if (line === undefined) {
    return <div class="diff-cell" data-change="blank" data-side={side} data-diff-row={row} aria-hidden="true" />;
  }
  const mark = line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : '';
  const before = side === 'after' ? null : line.before_line;
  const after = side === 'before' ? null : line.after_line;
  const target = cursor
    ? lineOf({
        side,
        change: line.kind,
        beforeLine: before === null ? undefined : String(before),
        afterLine: after === null ? undefined : String(after),
      })
    : undefined;
  return (
    <div
      class="diff-cell"
      data-wrap={String(wrap)}
      data-snapshot={snapshot ? '' : undefined}
      data-change={line.kind}
      data-before-line={before ?? undefined}
      data-after-line={after ?? undefined}
      data-side={side}
      data-diff-row={row}
      data-commentable={commentable ? '' : undefined}
      data-cursor={target === undefined ? undefined : ''}
      tabindex={target === undefined ? undefined : 0}
      role={target === undefined ? undefined : 'button'}
      aria-label={
        target === undefined
          ? undefined
          : `Comment on ${target.side === 'before' ? 'Before' : 'After'} Line ${target.line}`
      }
      aria-describedby={target === undefined ? undefined : 'glassbox-line-cursor-text'}
      data-definition-target={
        definition !== undefined && (definition.side === 'before' ? before : after) === definition.line ? '' : undefined
      }
    >
      {side === 'after' ? null : (
        <span class="diff-cell__number" aria-label={before === null ? undefined : `Before line ${before}`}>
          {before}
        </span>
      )}
      {side === 'before' ? null : (
        <span class="diff-cell__number" aria-label={after === null ? undefined : `After line ${after}`}>
          {after}
        </span>
      )}
      <span class="diff-cell__marker">{mark}</span>
      <code id={target === undefined ? undefined : 'glassbox-line-cursor-text'}>
        {markTokens(syntaxTokens(line.text, path, symbols), find === undefined ? [] : lineRanges(find, line)).map(
          (token) =>
            token.mark === null ? (
              <span data-token={token.kind}>{token.text}</span>
            ) : (
              <mark data-find={token.mark}>
                <span data-token={token.kind}>{token.text}</span>
              </mark>
            ),
        )}
        {line.ends_with_newline ? null : (
          <span class="diff-cell__marker" title="No newline at end of file">
            {' '}
            ∅
          </span>
        )}
      </code>
    </div>
  );
}
