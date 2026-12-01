import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Toolbar } from '@kerfjs/ui/toolbar';

import { AnalysisControls, wireAnalysisControls } from '../../../components/analysis/analysis-controls.js';
import { createAnalysisState } from '../../../components/analysis/analysis-state.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-analysis-toolbar';
const source = { kind: 'paths', before: 'before', after: 'after' } as const;
const selection = { path: 'review.ts', revision: 'fixture' };
const state = createAnalysisState(() => undefined, {
  start: () => Promise.resolve({ id: 1, status: 'complete', result: { files: [], skipped: [] } }),
  status: () => Promise.reject(new Error('Analysis already completed.')),
  cancel: (id) => Promise.resolve({ id, status: 'cancelled' }),
  wait: () => Promise.resolve(),
});
state.setSource(source);

export function AnalysisToolbarDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'analysis-toolbar' }}>
      {focusedExamples({
        populated: <Toolbar label="Review Analysis" trailing={<AnalysisControls id={id} state={state} />} />,
        overflow: (
          <Toolbar label="Comparison with a Long Review Title" trailing={<AnalysisControls id={id} state={state} />} />
        ),
        viewport: { width: 'full' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireAnalysisToolbarDemo(root: HTMLElement) {
  const analysis = wireAnalysisControls(root, id, state, () => selection);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.setSource(null);
    state.setSource(source);
  });
  return () => {
    analysis();
    reset();
  };
}
