import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { createContextExpansion } from '../../../components/diff/context-expansion.js';
import { createTextDiffState, TextDiff, wireContextExpander } from '../../../components/diff/text-diff.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { fixtureHunks } from './text-fixtures.js';

const split = createTextDiffState();
split.layout.value = 'split';
const contextId = 'focused-text-context';
const path = 'review.ts';
const total = 50;
const context = createContextExpansion(
  { value: { kind: 'text', revision: 'fixture', hunks: fixtureHunks, after_lines: total } },
  () => ({ source: { kind: 'paths', before: 'before', after: 'after' }, index: 0, path }),
  (_selection, _revision, { start, end }) =>
    Promise.resolve({
      lines: Array.from({ length: end - start + 1 }, (_, index) => ({
        text: `// Unchanged line ${start + index}`,
        ends_with_newline: true,
      })),
      total,
    }),
);
const inline = createTextDiffState();
inline.layout.value = 'inline';
const longHunks = fixtureHunks.map((hunk) => ({
  ...hunk,
  lines: hunk.lines.map((line) => ({
    ...line,
    text: line.text + ' // Record a durable checkout and review state before publishing.',
  })),
}));

export function TextDiffViewDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'text-diff-view' }}>
      {focusedExamples({
        populated: (
          <TextDiff
            hunks={fixtureHunks}
            path={path}
            state={split}
            context={{ id: contextId, total, expansion: context.expansion.value }}
          />
        ),
        overflow: <TextDiff hunks={longHunks} path={path} state={inline} />,
        viewport: { width: 'full' },
      })}
      {resetDemo(contextId)}
    </CatalogExampleStack>
  );
}

export function wireTextDiffViewDemo(root: HTMLElement) {
  const expand = wireContextExpander(root, contextId, (gap, direction) => void context.expand(gap, direction));
  const reset = wireDemoAction(root, `${contextId}:reset`, context.reset);
  return () => {
    expand();
    reset();
  };
}
