import { Button } from '@kerfjs/ui/button';
import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';

import { SettingsView, wireSettingsView } from '../../../components/settings/settings-view.js';
import { createSettingsViewState, settingsActions } from '../../../components/settings/settings-view-state.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'catalog-settings-view';
const state = createSettingsViewState();
state.active.value = true;
const fields = {
  appearance: 'Color Scheme',
  ai: 'Code Guidance Topics',
  renderers: 'Diagram Formats',
  storage: 'Saved Feedback',
};

export function SettingsViewDemo() {
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'settings-view' }}>
      <CatalogExample label="Settings Categories" viewport={{ width: 'full', height: 'app', frame: 'solid' }}>
        {state.active.value ? (
          <SettingsView
            id={id}
            state={state}
            section={{
              content: (
                <List>
                  <ListHeader label={fields[state.category.value]} />
                </List>
              ),
            }}
          />
        ) : (
          <Button action={settingsActions.open}>Open Settings</Button>
        )}
      </CatalogExample>
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireSettingsViewDemo(root: HTMLElement) {
  const view = wireSettingsView(root, id, state, () => undefined, { browserHistory: false });
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.active.value = true;
    state.category.value = 'appearance';
    state.rail.collapsed.value = false;
    state.rail.overlay.value = false;
    state.rail.size.value = 236;
  });
  return () => {
    view.dispose();
    reset();
  };
}
