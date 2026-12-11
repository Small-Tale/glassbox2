import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import {
  PluginRegistrySettings,
  wirePluginRegistrySettings,
} from '../../../components/settings/plugin-registry-settings.js';
import { createPluginRegistryState } from '../../../components/settings/plugin-registry-state.js';
import type { RendererRegistry } from '../../../shared/contract/renderer-registry.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'demo-plugin-registry-settings';
const sample: RendererRegistry = {
  choose: true,
  registrations: {
    drawings: { name: 'Drawing Preview', executable: '/fixtures/drawing-preview' },
    reports: { name: 'Report Preview', executable: '/fixtures/tools/report-preview' },
  },
  associations: { '.drawing': 'drawings', 'text/plain': 'reports' },
};

function demoRegistry(initial: RendererRegistry, mode: 'ready' | 'error' | 'loading' = 'ready') {
  let fixture = structuredClone(initial);
  const state = createPluginRegistryState({
    read() {
      return mode === 'error'
        ? Promise.reject(new Error('The renderer registry could not be read.'))
        : Promise.resolve(structuredClone(fixture));
    },
    choose: () => Promise.resolve('/fixtures/renderer-plugin'),
    register(key, registration) {
      if (registration === null) {
        fixture.registrations = Object.fromEntries(Object.entries(fixture.registrations).filter(([id]) => id !== key));
        fixture.associations = Object.fromEntries(Object.entries(fixture.associations).filter(([, id]) => id !== key));
      } else {
        fixture.registrations[key] = registration;
      }
      return Promise.resolve();
    },
    associate(type, renderer) {
      if (renderer === null) {
        fixture.associations = Object.fromEntries(Object.entries(fixture.associations).filter(([key]) => key !== type));
      } else fixture.associations[type] = renderer;
      return Promise.resolve();
    },
  });
  return {
    state,
    reset: () => {
      fixture = structuredClone(initial);
      state.close();
      if (mode === 'loading') state.loading.value = true;
      else void state.refresh();
    },
  };
}
const examples = [
  { name: 'Installed Plugins', id: `${id}-installed`, ...demoRegistry(sample) },
  {
    name: 'No Plugins Installed',
    id: `${id}-empty`,
    ...demoRegistry({ choose: false, registrations: {}, associations: {} }),
  },
  { name: 'Loading Registry', id: `${id}-loading`, ...demoRegistry(sample, 'loading') },
  { name: 'Registry Error', id: `${id}-error`, ...demoRegistry(sample, 'error') },
  {
    name: 'Long Executable Path',
    id: `${id}-long`,
    ...demoRegistry({
      ...sample,
      registrations: {
        ...sample.registrations,
        long: {
          name: 'Line Art and Technical Drawing Renderer',
          executable: '/fixtures/plugins/graphics/technical-drawings/draft-review/renderer',
        },
      },
    }),
  },
];

export function PluginRegistrySettingsDemo() {
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'plugin-registry-settings' }}>
      {examples.map(({ name, id, state }) => (
        <CatalogExample label={name} viewport={{ height: 'tall' }}>
          <PluginRegistrySettings id={id} state={state} />
          {resetDemo(id)}
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wirePluginRegistrySettingsDemo(root: HTMLElement) {
  const stops = examples.flatMap(({ id, state, reset }) => {
    reset();
    return [wirePluginRegistrySettings(root, id, state), wireDemoAction(root, `${id}:reset`, reset)];
  });
  return () => {
    for (const stop of stops) stop();
    for (const { state } of examples) state.close();
  };
}
