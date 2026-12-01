import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { ExportDialog, wireExportDialog } from '../../../components/handoff/export-dialog.js';
import { createExportState, type ExportPreview } from '../../../components/handoff/export-state.js';

const id = 'demo-hot-sheet-export';
const preview: ExportPreview = {
  destination: { name: 'Fieldnotes', path: 'Fieldnotes.hs2' },
  recent: [{ slug: 'FN-4QX8M2', title: 'Make review bundle writes atomic', status: 'started' }],
  feedback: {
    threads: 2,
    replies: 3,
    attachments: 1,
    paths: ['src/bundle.ts'],
    entries: [
      { id: 1, revision: 3, path: 'src/bundle.ts', excerpt: 'Use an atomic replacement.', replies: 2, attachments: 1 },
      { id: 2, revision: 2, path: 'src/bundle.ts', excerpt: 'Cover simultaneous writes.', replies: 1, attachments: 0 },
    ],
  },
  message: null,
};
const tickets = [...preview.recent, { slug: 'FN-7RX6CA', title: 'Verify the release guide', status: 'not_started' }];

const fixtures = [
  { id, label: 'Full Review Delivery', read: () => Promise.resolve(preview) },
  {
    id: `${id}-empty`,
    label: 'No Review Feedback',
    read: () =>
      Promise.resolve({
        ...preview,
        feedback: { threads: 0, replies: 0, attachments: 0, paths: [], entries: [] },
      }),
  },
  {
    id: `${id}-loading`,
    label: 'Finding the Hot Sheet Project',
    read: () => new Promise<ExportPreview>(() => undefined),
  },
  {
    id: `${id}-error`,
    label: 'Hot Sheet Project Error',
    read: () => Promise.reject(new Error('The Hot Sheet project could not be opened.')),
  },
  {
    id: `${id}-overflow`,
    label: 'Long Hot Sheet Project Name',
    read: () =>
      Promise.resolve({
        ...preview,
        destination: {
          name: 'Fieldnotes Compatibility Review Across Release Candidates and Long-Running Branches',
          path: 'Fieldnotes.hs2',
        },
      }),
  },
].map((fixture) => ({
  ...fixture,
  state: createExportState(
    fixture.read,
    () => Promise.resolve({ ticket: 'FN-4QX8M2', batch_id: 'example' }),
    (_destination, query) =>
      Promise.resolve(
        tickets.filter(({ slug, title }) => `${slug} ${title}`.toLowerCase().includes(query.toLowerCase())),
      ),
  ),
}));

export function ExportDialogDemo() {
  return (
    <CatalogExampleStack label="Hot Sheet Export" rootAttributes={{ 'data-demo': 'export-dialog' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <ExportDialog id={fixture.id} state={fixture.state} embedded />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireExportDialogDemo(root: HTMLElement) {
  const stops = fixtures.map((fixture) => {
    void fixture.state.open({ kind: 'difftool' }, () => Promise.resolve(true));
    return wireExportDialog(root, fixture.id, fixture.state).stop;
  });
  return () => {
    for (const stop of stops) stop();
  };
}
