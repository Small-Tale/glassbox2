import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { wireAnalysisSettingsDialog } from '../../../components/settings/analysis-settings-dialog.js';
import {
  type AnalysisPreferences,
  createAnalysisSettingsState,
} from '../../../components/settings/analysis-settings-state.js';
import { CodeGuidanceSettings } from '../../../components/settings/code-guidance-settings.js';

const id = 'demo-code-guidance';
type ReadSettings = NonNullable<Parameters<typeof createAnalysisSettingsState>[0]>;
type View = Awaited<ReturnType<ReadSettings>>;
const view = (guidance_topics: AnalysisPreferences['guidance_topics']): View => ({
  preferences: { provider: null, model: null, guidance_topics },
  provider_setup: 'available',
  providers: [],
});
const fixtures = [
  {
    id,
    label: 'Every Topic',
    read: () => Promise.resolve(view(['architecture', 'dependencies', 'error_handling', 'performance', 'testing'])),
  },
  { id: `${id}-some`, label: 'Some Topics', read: () => Promise.resolve(view(['testing'])) },
  { id: `${id}-none`, label: 'No Topics', read: () => Promise.resolve(view([])) },
  { id: `${id}-loading`, label: 'Reading Code Guidance', read: () => new Promise<View>(() => undefined) },
  {
    id: `${id}-error`,
    label: 'Code Guidance Read Error',
    read: () => Promise.reject(new Error('Code Guidance is temporarily unavailable.')),
  },
  {
    id: `${id}-save-error`,
    label: 'Autosave Error',
    read: () => Promise.resolve(view(['testing'])),
    write: () => Promise.reject(new Error('Could not save Code Guidance. Change a topic to try again.')),
  },
].map((fixture) => {
  let preferences: AnalysisPreferences | undefined;
  const state = createAnalysisSettingsState(
    async () => {
      const read = await fixture.read();
      return { ...read, preferences: preferences ?? read.preferences };
    },
    () => Promise.resolve([]),
    'write' in fixture
      ? fixture.write
      : (value) => {
          preferences = value;
          return Promise.resolve();
        },
  );
  return { ...fixture, state };
});

export function CodeGuidanceSettingsDemo() {
  return (
    <CatalogExampleStack label="Code Guidance" rootAttributes={{ 'data-demo': 'code-guidance-settings' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <CodeGuidanceSettings id={fixture.id} state={fixture.state} />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireCodeGuidanceSettingsDemo(root: HTMLElement) {
  const disposers = fixtures.map((fixture) => {
    void fixture.state.refresh(false);
    return wireAnalysisSettingsDialog(root, fixture.id, fixture.state);
  });
  return () => {
    for (const dispose of disposers) dispose();
  };
}
