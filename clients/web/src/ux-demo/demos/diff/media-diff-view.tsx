import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { MediaDiff, wireMediaDiff } from '../../../components/diff/media-diff.js';
import { createMediaDiffState } from '../../../components/diff/media-diff-state.ts';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { fixtureImages } from './media-fixtures.js';

const id = 'focused-media-view';
const state = createMediaDiffState();
const zoomed = createMediaDiffState();
zoomed.zoom.value = 200;

export function MediaDiffViewDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'media-diff-view' }}>
      {focusedExamples({
        populated: <MediaDiff id={id} images={fixtureImages} state={state} />,
        overflow: <MediaDiff id={`${id}-zoomed`} images={fixtureImages} state={zoomed} />,
        viewport: { width: 'full' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireMediaDiffViewDemo(root: HTMLElement) {
  const main = wireMediaDiff(root, id, state);
  const zoom = wireMediaDiff(root, `${id}-zoomed`, zoomed);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.mode.value = 'split';
    state.zoom.value = 100;
    state.focusReturn.value = null;
    zoomed.mode.value = 'split';
    zoomed.zoom.value = 200;
    zoomed.focusReturn.value = null;
  });
  return () => {
    main();
    zoom();
    reset();
  };
}
