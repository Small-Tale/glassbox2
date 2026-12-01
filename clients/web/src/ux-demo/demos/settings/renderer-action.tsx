import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { Toolbar } from '@kerfjs/ui/toolbar';
import { signal } from 'kerfjs';

import { RendererAction } from '../../../components/settings/renderer-action.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-renderer-action';
const activated = signal(false);

export function RendererActionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'renderer-action' }}>
      {focusedExamples({
        populated: (
          <>
            <Toolbar label="Diagram Renderers" trailing={<RendererAction id={id} />} />
            <Text role="status">{activated.value ? 'Open action dispatched.' : 'Ready.'}</Text>
          </>
        ),
        overflow: <Toolbar label="Diagram Renderers" trailing={<RendererAction id={id} />} />,
        viewport: { width: 'compact' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireRendererActionDemo(root: HTMLElement) {
  const action = wireDemoAction(root, `${id}:open`, () => {
    activated.value = true;
  });
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    activated.value = false;
  });
  return () => {
    action();
    reset();
  };
}
