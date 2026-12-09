import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Toolbar } from '@kerfjs/ui/toolbar';

import { wireMediaDiff } from '../../../components/diff/media-diff.js';
import { createMediaDiffState } from '../../../components/diff/media-diff-state.ts';
import { MediaDiffToolbar } from '../../../components/diff/media-diff-toolbar.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { fixtureImages } from './media-fixtures.js';

const id = 'focused-media-toolbar';
const state = createMediaDiffState();

export function MediaDiffToolbarDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'media-diff-toolbar' }}>
      {focusedExamples({
        populated: (
          <Toolbar
            label="Media Diff"
            trailing={<MediaDiffToolbar id={id} images={fixtureImages} state={state} allowRegions={false} />}
          />
        ),
        overflow: (
          <Toolbar
            label="Media Diff"
            trailing={<MediaDiffToolbar id={id} images={fixtureImages} state={state} allowRegions={false} />}
          />
        ),
        loading: (
          <Toolbar
            label="Media Diff"
            trailing={
              <MediaDiffToolbar id={id} images={fixtureImages} state={state} disabledReason="Loading comparison" />
            }
          />
        ),
        viewport: { width: 'full' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireMediaDiffToolbarDemo(root: HTMLElement) {
  const toolbar = wireMediaDiff(root, id, state);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.mode.value = 'split';
    state.preferred.value = 'split';
    state.zoom.value = 100;
  });
  return () => {
    toolbar();
    reset();
  };
}
