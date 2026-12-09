import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';

import { wireRendererDialog } from '../../../components/settings/renderer-dialog.js';
import { createRendererState } from '../../../components/settings/renderer-state.js';
import { RendererStatus } from '../../../components/settings/renderer-status.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-renderer-status';
const state = createRendererState();
const variable = 'GLASSBOX_CONTENT_RENDERER';
const key = 'renderer';

export function RendererStatusDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'renderer-status' }}>
      {focusedExamples({
        populated: (
          <RendererStatus
            id={id}
            renderer={{
              state: 'local',
              variable,
              key,
              source: 'environment',
              path: '/opt/glassbox/glassbox-render-local',
            }}
          />
        ),
        overflow: (
          <RendererStatus
            id={id}
            renderer={{
              state: 'custom',
              variable,
              key,
              source: 'settings',
              path: '/opt/glassbox/diagram-renderers/custom-renderer-for-long-paths',
            }}
          />
        ),
        empty: <RendererStatus id={id} renderer={{ state: 'not_configured', variable, key, source: 'none' }} />,
        error: (
          <RendererStatus
            id={id}
            renderer={{ state: 'missing', variable, key, source: 'settings', path: '/opt/missing-adapter' }}
          />
        ),
        viewport: { width: 'compact' },
      })}
      <Text role="status">{state.copied.value}</Text>
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireRendererStatusDemo(root: HTMLElement) {
  const renderer = wireRendererDialog(root, id, state);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.copied.value = '';
  });
  return () => {
    renderer();
    reset();
  };
}
