import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { List } from '@kerfjs/ui/list';
import { Row } from '@kerfjs/ui/row';

import { AnalysisContext } from '../../../components/analysis/analysis-context.js';
import { AnalysisControls, wireAnalysisControls } from '../../../components/analysis/analysis-controls.js';
import { createAnalysisState } from '../../../components/analysis/analysis-state.js';

const id = 'demo-analysis-controls';
const selection = { path: 'src/bundle.ts', revision: 'sample' };
type AnalysisOptions = NonNullable<Parameters<typeof createAnalysisState>[1]>;
const available: AnalysisOptions['start'] = (_, mode) =>
  Promise.resolve({
    id: 1,
    status: 'complete',
    result: {
      files: [
        {
          ...selection,
          analysis:
            mode === 'risk'
              ? { kind: 'risk', rationale: 'Review concurrent writes.' }
              : {
                  kind: 'guidance',
                  overview: 'Review the new bundle writer.',
                  steps: [
                    { side: 'after', line: 23, text: 'Start with the temporary filename.' },
                    { side: 'after', line: 24, text: 'Check that writes use different paths.' },
                  ],
                },
        },
      ],
      skipped: [],
    },
  });
const fixtures = [
  { id, label: 'Independent Review Controls', start: available, enabled: true },
  { id: `${id}-empty`, label: 'No Analysis Requested', start: available, enabled: false },
  {
    id: `${id}-file-loading`,
    label: 'Loading Comparison',
    start: available,
    enabled: false,
    disabledReason: 'Loading comparison',
  },
  {
    id: `${id}-loading`,
    label: 'Starting Analysis',
    start: () => new Promise<Awaited<ReturnType<AnalysisOptions['start']>>>(() => undefined),
    enabled: true,
  },
  {
    id: `${id}-error`,
    label: 'Analysis Provider Unavailable',
    start: () => Promise.resolve({ id: 1, status: 'unavailable' as const, message: 'The provider is unavailable.' }),
    enabled: true,
  },
  {
    id: `${id}-overflow`,
    label: 'Long Guidance Step',
    start: () =>
      Promise.resolve({
        id: 1,
        status: 'complete' as const,
        result: {
          files: [
            {
              ...selection,
              analysis: {
                kind: 'guidance' as const,
                overview: 'Review the bundle writer.',
                steps: [
                  {
                    side: 'after' as const,
                    line: 23,
                    text: 'Check that independent reviews use different temporary paths, preserve their previous revisions, and can recover after an interrupted replacement without losing an editable draft.',
                  },
                ],
              },
            },
          ],
          skipped: [],
        },
      }),
    enabled: true,
  },
].map((fixture) => {
  const state = createAnalysisState(() => undefined, {
    start: fixture.start,
    status: () => Promise.resolve({ id: 1, status: 'unavailable', message: 'The provider is unavailable.' }),
    cancel: () => Promise.resolve({ id: 1, status: 'cancelled' }),
    wait: () => Promise.resolve(),
  });
  state.setSource({ kind: 'difftool' });
  return { ...fixture, state };
});

export function AnalysisControlsDemo() {
  return (
    <CatalogExampleStack label="Review Analysis" rootAttributes={{ 'data-demo': 'analysis-controls' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'compact' }}>
          <List gap="m">
            <Row gap="xs" rootAttributes={{ 'data-analysis-specimen-controls': '' }}>
              <AnalysisControls id={fixture.id} state={fixture.state} disabledReason={fixture.disabledReason} />
            </Row>
            <AnalysisContext id={fixture.id} state={fixture.state} selection={selection} />
          </List>
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireAnalysisControlsDemo(root: HTMLElement) {
  const stops = fixtures.map((fixture) => {
    if (fixture.enabled) void fixture.state.toggle('guidance', selection);
    return wireAnalysisControls(root, fixture.id, fixture.state, () => selection);
  });
  return () => {
    for (const stop of stops) stop();
  };
}
