import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { EmptyState } from '@kerfjs/ui/empty-state';

import { MediaDiff, wireMediaDiff } from '../../../components/diff/media-diff.js';
import { createMediaDiffState } from '../../../components/diff/media-diff-state.ts';
import { MediaDiffToolbar } from '../../../components/diff/media-diff-toolbar.js';
import {
  createReviewWorkbenchState,
  ReviewWorkbench,
  wireReviewWorkbench,
} from '../../../components/review/review-workbench.js';
import { SourceContext } from '../../../components/review/source-context.js';
import { comparisonContentExamples } from './comparison-content-examples.js';
import { fixtureImages as images } from './media-fixtures.js';

const id = 'catalog-media-diff';
const workbench = createReviewWorkbenchState();
const state = createMediaDiffState();
const zoomed = createMediaDiffState();
zoomed.zoom.value = 200;
export function MediaDiffDemo() {
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'media-diff' }}>
      <CatalogExample label="Image Review" viewport={{ width: 'full', height: 'app', frame: 'solid' }}>
        <ReviewWorkbench
          id={id}
          state={workbench}
          projectTitle="Fieldnotes"
          comparisonTitle="mark.svg"
          inspectorTitle="Inspector"
          navigator={<SourceContext identity="feature/review-bundles" comparison="Working tree" />}
          comparison={<MediaDiff id={id} images={images} state={state} />}
          comparisonToolbar={<MediaDiffToolbar id={id} images={images} state={state} />}
          inspector={<EmptyState title="No Discussion Selected" />}
        />
      </CatalogExample>
      {comparisonContentExamples()}
      <CatalogExample label="Zoomed Image" viewport={{ width: 'medium', height: 'short', frame: 'solid' }}>
        <MediaDiff id={`${id}-zoomed`} images={images} state={zoomed} />
      </CatalogExample>
    </CatalogExampleStack>
  );
}

export function wireMediaDiffDemo(root: HTMLElement) {
  const stopView = wireReviewWorkbench(root, id, workbench);
  const stopToolbar = wireMediaDiff(root, id, state);
  return () => {
    stopToolbar();
    stopView();
  };
}
