import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Toolbar } from '@kerfjs/ui/toolbar';

import { createTextDiffState } from '../../../components/diff/text-diff.js';
import { TextDiffToolbar, wireTextDiffToolbar } from '../../../components/diff/text-diff-toolbar.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-text-toolbar';
const state = createTextDiffState();

export function TextDiffToolbarDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'text-diff-toolbar' }}>
      {focusedExamples({
        populated: <Toolbar label="Text Diff" trailing={<TextDiffToolbar id={id} state={state} />} />,
        loading: (
          <Toolbar
            label="Text Diff"
            trailing={<TextDiffToolbar id={id} state={state} disabledReason="Loading comparison" />}
          />
        ),
        overflow: <Toolbar label="Text Diff" trailing={<TextDiffToolbar id={id} state={state} />} />,
        viewport: { width: 'full' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireTextDiffToolbarDemo(root: HTMLElement) {
  const toolbar = wireTextDiffToolbar(root, id, state);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.layout.value = null;
    state.wrap.value = true;
  });
  return () => {
    toolbar();
    reset();
  };
}
