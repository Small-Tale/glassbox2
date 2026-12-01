import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';

import { createReviewSourceState } from '../../../components/review/review-source.js';
import { SourceForm, wireSourceForm } from '../../../components/review/source-form.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-source-form';
const result = { identity: 'Fieldnotes', branch: 'main', comparison: 'Working tree', files: [] };
const state = createReviewSourceState(undefined, () => Promise.resolve(result));
const busy = createReviewSourceState();
busy.pending.value = true;
const failed = createReviewSourceState(undefined, () =>
  Promise.reject(new Error('Could not open the repository. Check the path.')),
);
failed.error.value = 'Could not open the repository. Check the path.';
const populated = createReviewSourceState(undefined, () => Promise.resolve(result));
populated.fields.value = { repository: 'Fieldnotes' };
const overflow = createReviewSourceState(undefined, () => Promise.resolve(result));
overflow.fields.value = { repository: 'A repository folder with a long name for testing the form' };

export function SourceFormDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'source-form' }}>
      {focusedExamples({
        populated: <SourceForm id={`${id}-populated`} state={populated} />,
        overflow: <SourceForm id={`${id}-overflow`} state={overflow} />,
        empty: <SourceForm id={id} state={state} />,
        loading: <SourceForm id={`${id}-loading`} state={busy} />,
        error: <SourceForm id={`${id}-error`} state={failed} />,
        viewport: { width: 'sidebar' },
      })}
      {state.review.value === null ? null : <Text role="status">{`Opened ${state.review.value.identity}.`}</Text>}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireSourceFormDemo(root: HTMLElement) {
  const stops = [
    wireSourceForm(root, id, state),
    wireSourceForm(root, `${id}-populated`, populated),
    wireSourceForm(root, `${id}-overflow`, overflow),
    wireSourceForm(root, `${id}-error`, failed),
    wireSourceForm(root, `${id}-loading`, busy),
    wireDemoAction(root, `${id}:reset`, () => {
      state.review.value = null;
      state.activeSource.value = null;
      state.fields.value = {};
      state.sourceKind.value = 'git';
      state.gitMode.value = 'working_tree';
      populated.fields.value = { repository: 'Fieldnotes' };
      overflow.fields.value = { repository: 'A repository folder with a long name for testing the form' };
      failed.error.value = 'Could not open the repository. Check the path.';
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
