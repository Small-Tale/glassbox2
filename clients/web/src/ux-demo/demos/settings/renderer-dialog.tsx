import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { RendererDialog, wireRendererDialog } from '../../../components/settings/renderer-dialog.js';
import { createRendererState, type Readiness } from '../../../components/settings/renderer-state.js';

const installation = {
  graphviz: 'https://graphviz.org/download/',
  mermaid: 'https://github.com/mermaid-js/mermaid-cli',
  plantuml: 'https://plantuml.com/starting',
};

const format = (
  id: keyof typeof installation,
  name: string,
  extensions: string[],
  state: Readiness['formats'][number]['state'],
) => ({
  id,
  name,
  extensions,
  state,
  requirements: [],
  install: installation[id],
});

const adapter = '/opt/glassbox/glassbox-render-local';
const renderer = { variable: 'GLASSBOX_CONTENT_RENDERER', key: 'renderer' };
/** Every path source in one row set: detected, unset, from a variable, saved, and a saved path not found. */
const setup = (): Readiness => ({
  choose: true,
  renderer: { ...renderer, state: 'local', source: 'settings', path: adapter },
  formats: [
    {
      ...format('graphviz', 'Graphviz', ['.dot', '.gv'], 'ready'),
      requirements: [
        {
          label: 'Graphviz dot executable',
          variable: 'GLASSBOX_GRAPHVIZ_EXECUTABLE',
          key: 'graphviz',
          state: 'ok',
          source: 'detected',
          path: '/opt/homebrew/bin/dot',
        },
      ],
    },
    {
      ...format('mermaid', 'Mermaid', ['.mmd', '.mermaid'], 'needs_setup'),
      requirements: [
        {
          label: 'Mermaid CLI executable',
          variable: 'GLASSBOX_MERMAID_EXECUTABLE',
          key: 'mermaid',
          state: 'unset',
          source: 'none',
        },
      ],
      install_command: 'brew install mermaid-cli',
    },
    {
      ...format('plantuml', 'PlantUML', ['.puml', '.plantuml'], 'needs_setup'),
      requirements: [
        {
          label: 'Java executable',
          variable: 'GLASSBOX_JAVA_EXECUTABLE',
          key: 'java',
          state: 'ok',
          source: 'environment',
          path: '/usr/bin/java',
        },
        {
          label: 'PlantUML jar',
          variable: 'GLASSBOX_PLANTUML_JAR',
          key: 'plantuml_jar',
          state: 'missing',
          source: 'settings',
          path: '/opt/plantuml/plantuml.jar',
        },
      ],
    },
  ],
});

/** A fixture whose saved paths change the next read, as the host's would. Absolute paths are accepted as found. */
function editable(initial: () => Readiness) {
  let readiness = initial();
  const read = () => Promise.resolve(structuredClone(readiness));
  const write = (key: string, path: string | null) => {
    if (path !== null && !path.startsWith('/')) return Promise.reject(new Error('Enter an absolute path.'));
    const update = <T extends { key: string; source: string; state: string; path?: string }>(item: T): T =>
      item.key !== key
        ? item
        : path === null
          ? { ...item, source: 'none', state: item.key === 'renderer' ? 'not_configured' : 'unset', path: undefined }
          : { ...item, source: 'settings', state: item.key === 'renderer' ? 'local' : 'ok', path };
    readiness = {
      ...readiness,
      renderer: update(readiness.renderer),
      formats: readiness.formats.map((item) => {
        const requirements = item.requirements.map(update);
        if (requirements.length === 0) return item;
        return {
          ...item,
          requirements,
          state: requirements.every(({ state }) => state === 'ok') ? 'ready' : 'needs_setup',
        };
      }),
    };
    return Promise.resolve();
  };
  // GB2-HY9XHM: the desktop app's file dialog, answered with a fixed synthetic path.
  const choose = async (key: string) => {
    const path = `/opt/tools/${key}`;
    await write(key, path);
    return path;
  };
  return createRendererState(read, write, choose);
}

const fixtures: { id: string; label: string; readiness: Readiness }[] = [
  {
    id: 'demo-renderers-none',
    label: 'No Renderer Configured',
    readiness: {
      choose: false,
      renderer: { ...renderer, state: 'not_configured', source: 'none' },
      formats: [
        format('graphviz', 'Graphviz', ['.dot', '.gv'], 'builtin'),
        format('mermaid', 'Mermaid', ['.mmd', '.mermaid'], 'builtin'),
        format('plantuml', 'PlantUML', ['.puml', '.plantuml'], 'unavailable'),
      ],
    },
  },
  {
    id: 'demo-renderers-custom',
    label: 'Custom Renderer',
    readiness: {
      choose: false,
      renderer: { ...renderer, state: 'custom', source: 'environment', path: '/opt/team/diagram-renderer' },
      formats: [
        format('graphviz', 'Graphviz', ['.dot', '.gv'], 'unchecked'),
        format('mermaid', 'Mermaid', ['.mmd', '.mermaid'], 'unchecked'),
        format('plantuml', 'PlantUML', ['.puml', '.plantuml'], 'unchecked'),
      ],
    },
  },
];
const states = [
  { id: 'demo-renderers-setup', label: 'Local Adapter Needing Setup', state: editable(setup) },
  {
    id: 'demo-renderers-save-error',
    label: 'Path Save Error',
    state: createRendererState(
      () => Promise.resolve(setup()),
      () => Promise.reject(new Error('Could not save the path. Try again.')),
    ),
  },
  ...fixtures.map((fixture) => ({
    ...fixture,
    state: createRendererState(() => Promise.resolve(fixture.readiness)),
  })),
  {
    id: 'demo-renderers-loading',
    label: 'Checking Renderer Readiness',
    state: createRendererState(() => new Promise<Readiness>(() => undefined)),
  },
  {
    id: 'demo-renderers-error',
    label: 'Renderer Readiness Error',
    state: createRendererState(() => Promise.reject(new Error('Renderer readiness is temporarily unavailable.'))),
  },
  {
    id: 'demo-renderers-overflow',
    label: 'Long Renderer Path',
    state: createRendererState(() =>
      Promise.resolve({
        choose: false,
        renderer: {
          ...renderer,
          state: 'custom',
          source: 'settings',
          path: '/opt/glassbox/compatibility-verification/release-candidate-tools/diagram-conversion/glassbox-render-local',
        },
        formats: [format('graphviz', 'Graphviz', ['.dot', '.gv'], 'unchecked')],
      }),
    ),
  },
];

export function RendererDialogDemo() {
  return (
    <CatalogExampleStack label="Plugins" rootAttributes={{ 'data-demo': 'renderer-dialog' }}>
      {states.map(({ id, label, state }) => (
        <CatalogExample label={label} viewport={{ width: 'full' }}>
          <RendererDialog id={id} state={state} embedded />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireRendererDialogDemo(root: HTMLElement) {
  const stops = states.map(({ id, state }) => {
    void state.refresh();
    return wireRendererDialog(root, id, state);
  });
  return () => {
    for (const stop of stops) stop();
  };
}
