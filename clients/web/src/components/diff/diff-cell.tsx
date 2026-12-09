import './diff-cell.css';

import { type SafeHtml } from 'kerfjs';

import type { Definition } from '../review/definition-navigation.js';
import { type FindResult, lineRanges, markTokens } from './diff-find.js';
import { type DiffLine, syntaxTokens } from './text-diff-model.js';

export type LineControl = (side: 'before' | 'after', line: number) => SafeHtml;

export function DiffCell({
  line,
  side,
  path,
  lineControl,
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
  lineControl?: LineControl;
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
      data-definition-target={
        definition !== undefined && (definition.side === 'before' ? before : after) === definition.line ? '' : undefined
      }
    >
      {side === 'after' ? null : (
        <span class="diff-cell__number" aria-label={before === null ? undefined : `Before line ${before}`}>
          {before}
          {before === null || lineControl === undefined ? null : (
            <span class="diff-cell__action">{lineControl('before', before)}</span>
          )}
        </span>
      )}
      {side === 'before' ? null : (
        <span class="diff-cell__number" aria-label={after === null ? undefined : `After line ${after}`}>
          {after}
          {after === null || lineControl === undefined ? null : (
            <span class="diff-cell__action">{lineControl('after', after)}</span>
          )}
        </span>
      )}
      <span class="diff-cell__marker">{mark}</span>
      <code>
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
