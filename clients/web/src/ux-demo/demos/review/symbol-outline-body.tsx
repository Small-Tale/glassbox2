import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { signal } from 'kerfjs';

import { createSymbolOutline } from '../../../components/review/symbol-outline.js';
import { SymbolOutlineBody } from '../../../components/review/symbol-outline-body.js';
import { wireSymbolOutline } from '../../../components/review/symbol-outline-dialog.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-outline-body';
const revealed = signal('');
const path = 'review.ts';
const selection = {
  source: { kind: 'git', directory: '.', mode: { kind: 'working_tree' } },
  index: 0,
  path,
  revision: 'fixture',
  status: 'modified',
} as const;
function fixture(name: string) {
  const state = createSymbolOutline();
  state.result.value = {
    status: 'found',
    file: { side: 'after', path, index: 0, revision: 'fixture', diff_revision: 'fixture', text: '' },
    truncated: false,
    symbols: name === '' ? [] : [{ name, kind: 'function', line: 2, depth: 0 }],
  };
  return state;
}
const populated = fixture('openReview');
const empty = fixture('');
const busy = createSymbolOutline();
busy.loading.value = true;
const failed = createSymbolOutline();
failed.error.value = 'The selected revision is unavailable.';
const overflow = fixture('openComparisonForAnUnusuallyLongRepositoryAndRevisionName');

export function SymbolOutlineBodyDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'symbol-outline-body' }}>
      {focusedExamples({
        populated: (
          <div id={`${id}-ready`}>
            <SymbolOutlineBody id={`${id}-ready`} state={populated} />
          </div>
        ),
        overflow: (
          <div id={`${id}-overflow`}>
            <SymbolOutlineBody id={`${id}-overflow`} state={overflow} />
          </div>
        ),
        empty: <SymbolOutlineBody id={`${id}-empty`} state={empty} />,
        loading: <SymbolOutlineBody id={`${id}-loading`} state={busy} />,
        error: <SymbolOutlineBody id={`${id}-error`} state={failed} />,
        viewport: { width: 'compact' },
      })}
      <Text role="status">{revealed.value}</Text>
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireSymbolOutlineBodyDemo(root: HTMLElement) {
  const reveal = (destination: { line: number }) => {
    revealed.value = `Selected line ${destination.line}.`;
    return Promise.resolve();
  };
  const ready = wireSymbolOutline(root, `${id}-ready`, populated, () => selection, reveal);
  const long = wireSymbolOutline(root, `${id}-overflow`, overflow, () => selection, reveal);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    revealed.value = '';
    populated.collapsed.value = new Set();
    overflow.collapsed.value = new Set();
  });
  return () => {
    ready();
    long();
    reset();
  };
}
