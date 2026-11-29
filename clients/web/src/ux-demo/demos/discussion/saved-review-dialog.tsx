import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import {
  createSavedReviewState,
  SavedReviewDialog,
  wireSavedReviewDialog,
} from '../../../components/discussion/saved-review-dialog.js';
import type { SavedView } from '../../../components/discussion/saved-review-state.js';
import type { ReviewSource } from '../../../components/review/review-source.js';

const id = 'demo-saved-reviews';
const source: ReviewSource = { kind: 'paths', before: 'before', after: 'after' };
const changedPaths = new Set(['src/settings.ts']);
const empty: SavedView = { reviews: [], active: false, paths: [] };
const savedAt = 1_790_000_000;
const load =
  (names: string[]) =>
  (_source: ReviewSource, review?: string): Promise<SavedView> =>
    Promise.resolve({
      reviews: names.map((name) => ({ id: name, updated_at: savedAt })),
      active: review !== undefined,
      paths: review === undefined ? [] : ['src/settings.ts', 'src/format.ts'],
    });
const fixtures = [
  { id, label: 'Reopen and Find Stale Discussions', read: load(['review-Example']) },
  { id: `${id}-empty`, label: 'No Saved Reviews', read: load([]) },
  { id: `${id}-loading`, label: 'Loading Saved Reviews', read: () => new Promise<SavedView>(() => undefined) },
  {
    id: `${id}-error`,
    label: 'Saved Reviews Read Error',
    read: () => Promise.reject(new Error('Saved reviews are temporarily unavailable.')),
  },
  {
    id: `${id}-overflow`,
    label: 'Long Saved Review Name',
    read: load(['review-Release-candidate-compatibility-verification-across-long-lived-branches']),
  },
].map((fixture) => ({ ...fixture, state: createSavedReviewState(fixture.read, () => Promise.resolve(empty)) }));

export function SavedReviewDialogDemo() {
  return (
    <CatalogExampleStack label="Saved Reviews" rootAttributes={{ 'data-demo': 'saved-review-dialog' }}>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'full' }}>
          <SavedReviewDialog id={fixture.id} state={fixture.state} changedPaths={changedPaths} embedded />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireSavedReviewDialogDemo(root: HTMLElement) {
  const disposers = fixtures.map((fixture) => {
    void fixture.state.update(source);
    return wireSavedReviewDialog(
      root,
      fixture.id,
      fixture.state,
      () => source,
      () => changedPaths,
      () => {},
      () => Promise.resolve(false),
    ).dispose;
  });
  return () => {
    for (const dispose of disposers) dispose();
  };
}
