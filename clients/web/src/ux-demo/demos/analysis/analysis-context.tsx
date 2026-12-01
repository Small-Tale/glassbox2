import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { AnalysisContext } from '../../../components/analysis/analysis-context.js';
import { wireAnalysisControls } from '../../../components/analysis/analysis-controls.js';
import { createAnalysisState } from '../../../components/analysis/analysis-state.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-analysis-context';
const selection = { path: 'review.ts', revision: 'fixture' };
function guidance(text: string) {
  const state = createAnalysisState(() => undefined);
  state.modes.guidance.enabled.value = true;
  state.modes.guidance.status.value = {
    id: 1,
    status: 'complete',
    result: {
      files: [
        {
          ...selection,
          analysis: {
            kind: 'guidance',
            overview: text,
            steps: [
              { side: 'after', line: 2, text },
              { side: 'after', line: 3, text: 'Compare the next change.' },
            ],
          },
        },
      ],
      skipped: [],
    },
  };
  return state;
}
const ready = guidance('Review the comparison setup.');
const overflow = guidance(
  'Check how the current review keeps the active file and existing discussion when an unrelated request finishes.',
);
const busy = createAnalysisState(() => undefined);
busy.modes.guidance.enabled.value = true;
busy.modes.guidance.pending.value = true;
const failed = createAnalysisState(() => undefined);
failed.modes.guidance.enabled.value = true;
failed.modes.guidance.error.value = 'The provider could not analyze this comparison.';

export function AnalysisContextDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'analysis-context' }}>
      {focusedExamples({
        populated: <AnalysisContext id={id} state={ready} selection={selection} />,
        overflow: <AnalysisContext id={`${id}-long`} state={overflow} selection={selection} />,
        loading: <AnalysisContext id={`${id}-busy`} state={busy} selection={selection} />,
        error: <AnalysisContext id={`${id}-failed`} state={failed} selection={selection} />,
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireAnalysisContextDemo(root: HTMLElement) {
  const review = wireAnalysisControls(root, id, ready, () => selection);
  const long = wireAnalysisControls(root, `${id}-long`, overflow, () => selection);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    ready.stepIndex.value = 0;
    overflow.stepIndex.value = 0;
  });
  return () => {
    review();
    long();
    reset();
  };
}
