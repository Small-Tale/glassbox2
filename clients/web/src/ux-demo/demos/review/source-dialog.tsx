import { Button } from '@kerfjs/ui/button';
import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';

import { createReviewSourceState, type ReviewFiles } from '../../../components/review/review-source.js';
import { SourceDialog, wireSourceDialog } from '../../../components/review/source-dialog.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'demo-comparison-source';
const sample: ReviewFiles = { identity: 'Fieldnotes', branch: 'main', comparison: 'Working tree', files: [] };
const fixtures = [
  { suffix: 'empty', label: 'Empty Comparison', kind: 'git', fields: {} },
  { suffix: 'git', label: 'Git Repository', kind: 'git', fields: { repository: 'Fieldnotes' } },
  {
    suffix: 'paths',
    label: 'Files or Folders',
    kind: 'paths',
    fields: { 'before-path': 'before.txt', 'after-path': 'after.txt' },
  },
  {
    suffix: 'invalid',
    label: 'Unavailable Repository',
    kind: 'git',
    fields: { repository: 'missing-folder' },
    load: () => Promise.reject(new Error('Could not open the repository. Check the path.')),
  },
  {
    suffix: 'pending',
    label: 'Opening a Repository',
    kind: 'git',
    fields: { repository: 'Fieldnotes' },
    load: () =>
      new Promise<ReviewFiles>((resolve) => {
        // The capture opens this as its final frame and owns the page lifetime.
        if (new URLSearchParams(window.location.search).get('comparison') !== '1') {
          window.setTimeout(() => {
            resolve(sample);
          }, 1_200);
        }
      }),
  },
  {
    suffix: 'overflow',
    label: 'Long Source Paths',
    kind: 'paths',
    fields: {
      'before-path': 'fieldnotes-release-candidates/localized-guide-before-migration.txt',
      'after-path': 'fieldnotes-release-candidates/localized-guide-after-migration.txt',
    },
  },
] as const;
const examples = fixtures.map((fixture) => ({
  ...fixture,
  id: `${id}-${fixture.suffix}`,
  state: createReviewSourceState(undefined, 'load' in fixture ? fixture.load : () => Promise.resolve(sample)),
}));

function resetSources() {
  for (const { state, fields, kind } of examples) {
    state.review.value = null;
    state.activeSource.value = null;
    state.fields.value = fields;
    state.sourceKind.value = kind;
    state.gitMode.value = 'working_tree';
    state.error.value = '';
    state.formOpen.value = false;
  }
}
resetSources();

export function SourceDialogDemo() {
  return (
    <CatalogExampleStack label="Comparison Source" rootAttributes={{ 'data-demo': 'source-dialog' }}>
      {examples.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <Button action={`${fixture.id}:open`} ariaHasPopup="dialog">
            Choose Comparison
          </Button>
          <SourceDialog id={fixture.id} state={fixture.state} />
          {fixture.state.review.value === null ? null : <Text role="status">{`Opened ${sample.identity}.`}</Text>}
        </CatalogExample>
      ))}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireSourceDialogDemo(root: HTMLElement) {
  const stops = examples.map((fixture) => wireSourceDialog(root, fixture.id, fixture.state));
  stops.push(wireDemoAction(root, `${id}:reset`, resetSources));
  return () => {
    for (const stop of stops) stop();
  };
}
