import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { StorageDialog, wireStorageDialog } from '../../../components/settings/storage-dialog.js';
import { createStorageState, type Retention, type Usage } from '../../../components/settings/storage-state.js';

const id = 'demo-feedback-storage';
const usage: Usage = {
  bytes: 48_000,
  bundles: 2,
  retention: { kind: 'count', count: 50 },
  projects: [{ project: 'Fieldnotes', bytes: 48_000, bundles: 2 }],
};
const emptyUsage: Usage = { ...usage, bytes: 0, bundles: 0, projects: [] };

function fixtureState(read: () => Promise<Usage>) {
  let cleared = false;
  let retention: Retention | undefined;
  return createStorageState(
    async () => {
      const current = cleared ? emptyUsage : await read();
      return { ...current, retention: retention ?? current.retention };
    },
    async () => {
      const previous = await read();
      cleared = true;
      return { removed_bundles: previous.bundles, reclaimed_bytes: previous.bytes, active_bundles: 0, problems: [] };
    },
    (policy) => {
      retention = policy;
      return Promise.resolve({ removed_bundles: 0, reclaimed_bytes: 0, active_bundles: 0, problems: [] });
    },
  );
}

const state = fixtureState(() => Promise.resolve(usage));
const empty = fixtureState(() => Promise.resolve(emptyUsage));
const loading = fixtureState(() => new Promise<Usage>(() => undefined));
const error = fixtureState(() => Promise.reject(new Error('Review storage is temporarily unavailable.')));
const overflow = fixtureState(() =>
  Promise.resolve({
    ...usage,
    projects: [
      {
        project: 'Review-bundles-for-release-candidates-and-long-running-compatibility-verification',
        bytes: 48_000,
        bundles: 2,
      },
    ],
  }),
);
const fixtures = [
  { label: 'Usage and Cleanup', id, state },
  {
    label: 'Retention by Age',
    id: `${id}-days`,
    state: fixtureState(() => Promise.resolve({ ...usage, retention: { kind: 'days', days: 30 } })),
  },
  { label: 'No Saved Reviews', id: `${id}-empty`, state: empty },
  { label: 'Loading Storage Usage', id: `${id}-loading`, state: loading },
  { label: 'Storage Read Error', id: `${id}-error`, state: error },
  { label: 'Long Project Name', id: `${id}-overflow`, state: overflow },
];

export function StorageDialogDemo() {
  return (
    <CatalogExampleStack label="Review Storage" rootAttributes={{ 'data-demo': 'storage-dialog' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <StorageDialog id={fixture.id} state={fixture.state} embedded />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireStorageDialogDemo(root: HTMLElement) {
  const disposers = fixtures.map((fixture) => {
    void fixture.state.refresh();
    return wireStorageDialog(root, fixture.id, fixture.state);
  });
  return () => {
    for (const dispose of disposers) dispose();
  };
}
