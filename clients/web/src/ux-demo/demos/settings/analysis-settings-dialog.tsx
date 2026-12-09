import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import {
  AnalysisSettingsDialog,
  wireAnalysisSettingsDialog,
} from '../../../components/settings/analysis-settings-dialog.js';
import {
  type AnalysisPreferences,
  createAnalysisSettingsState,
} from '../../../components/settings/analysis-settings-state.js';

const id = 'demo-analysis-settings';
type DemoProvider = { id: string; name: string; executable: string; model_efforts?: Record<string, string[]> };
const provider: DemoProvider = {
  id: 'desktop',
  name: 'Desktop Adapter',
  executable: '/opt/glassbox/desktop-adapter',
  // GB2-04KFSP: only the careful model declares effort levels, so the quick one shows Effort disabled.
  model_efforts: { 'desktop-careful': ['low', 'medium', 'high', 'xhigh', 'max'] },
};
type ReadSettings = NonNullable<Parameters<typeof createAnalysisSettingsState>[0]>;
function fixtureRead(
  providers: DemoProvider[],
  providerSetup: Awaited<ReturnType<ReadSettings>>['provider_setup'] = 'available',
  saved: Partial<AnalysisPreferences> = {},
): ReadSettings {
  return () =>
    Promise.resolve({
      preferences: { provider: providers[0]?.id ?? null, guidance_topics: ['testing'], ...saved },
      provider_setup: providerSetup,
      providers,
    });
}
const fixtures = [
  { id, label: 'Provider and Guidance Preferences', read: fixtureRead([provider]) },
  {
    id: `${id}-backups`,
    label: 'Backup Providers',
    read: fixtureRead([
      provider,
      { id: 'backup-local', name: 'Local Backup', executable: '/opt/glassbox/local-backup' },
      { id: 'backup-remote', name: 'Remote Backup', executable: '/opt/glassbox/remote-backup' },
    ]),
  },
  {
    id: `${id}-ordered-backups`,
    label: 'Ordered Backups With Their Own Models',
    read: fixtureRead(
      [
        provider,
        { id: 'backup-local', name: 'Local Backup', executable: '/opt/glassbox/local-backup' },
        { id: 'backup-remote', name: 'Remote Backup', executable: '/opt/glassbox/remote-backup' },
      ],
      'available',
      {
        backup_providers: ['backup-remote', 'backup-local'],
        provider_defaults: {
          desktop: { model: 'desktop-careful', effort: 'high' },
          'backup-remote': { model: 'backup-remote-quick' },
        },
      },
    ),
  },
  { id: `${id}-empty`, label: 'No Available Providers', read: fixtureRead([], 'unconfigured') },
  { id: `${id}-missing`, label: 'Configured Provider Missing', read: fixtureRead([], 'not_found') },
  {
    id: `${id}-loading`,
    label: 'Reading AI Tools',
    read: () => new Promise<Awaited<ReturnType<ReadSettings>>>(() => undefined),
  },
  {
    id: `${id}-error`,
    label: 'AI Tools Read Error',
    read: () => Promise.reject(new Error('AI Tools is temporarily unavailable.')),
  },
  {
    id: `${id}-save-error`,
    label: 'Autosave Error',
    read: fixtureRead([provider]),
    write: () => Promise.reject(new Error('Could not save AI Tools. Change a setting to try again.')),
  },
  {
    id: `${id}-overflow`,
    label: 'Long Provider Name',
    read: fixtureRead([
      { ...provider, name: 'Desktop Adapter for release-candidate compatibility and migration review' },
    ]),
  },
].map((fixture) => {
  let preferences: AnalysisPreferences | undefined;
  const state = createAnalysisSettingsState(
    async () => {
      const view = await fixture.read();
      return { ...view, preferences: preferences ?? view.preferences };
    },
    (listed) => Promise.resolve([`${listed}-careful`, `${listed}-quick`]),
    'write' in fixture
      ? fixture.write
      : (value) => {
          preferences = value;
          return Promise.resolve();
        },
  );
  return { ...fixture, state };
});

export function AnalysisSettingsDialogDemo() {
  return (
    <CatalogExampleStack label="AI Tools" rootAttributes={{ 'data-demo': 'analysis-settings-dialog' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <AnalysisSettingsDialog id={fixture.id} state={fixture.state} embedded />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireAnalysisSettingsDialogDemo(root: HTMLElement) {
  const disposers = fixtures.map((fixture) => {
    void fixture.state.refresh();
    return wireAnalysisSettingsDialog(root, fixture.id, fixture.state);
  });
  return () => {
    for (const dispose of disposers) dispose();
  };
}
