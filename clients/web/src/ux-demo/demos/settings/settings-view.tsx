import { Button } from '@kerfjs/ui/button';
import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';

import { createTextDiffState } from '../../../components/diff/text-diff.js';
import { TextDiffToolbar, wireTextDiffToolbar } from '../../../components/diff/text-diff-toolbar.js';
import {
  renderSettingsModeButton,
  SettingsView,
  wireSettingsView,
} from '../../../components/settings/settings-view.js';
import { createSettingsViewState, settingsActions } from '../../../components/settings/settings-view-state.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'catalog-settings-view';
const toolbarId = 'catalog-settings-layout';
const state = createSettingsViewState();
const layout = createTextDiffState();
state.active.value = true;
const fields = {
  general: 'Appearance',
  ai: 'Default Provider',
  guidance: 'Topics',
  renderers: 'Diagram Formats',
  storage: 'Saved Reviews',
};

export function SettingsViewDemo() {
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'settings-view' }}>
      <CatalogExample label="Settings Categories" viewport={{ width: 'full', height: 'app', frame: 'solid' }}>
        {state.active.value ? (
          <SettingsView
            id={id}
            state={state}
            toolbar={{
              trailing: (
                <TextDiffToolbar
                  id={toolbarId}
                  state={layout}
                  settings={renderSettingsModeButton(true)}
                  disabledReason="Available in the comparison"
                  settingsActive
                />
              ),
            }}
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
  const toolbar = wireTextDiffToolbar(root, toolbarId, layout);
  const view = wireSettingsView(root, id, state, () => undefined, {
    browserHistory: false,
    reviewModeActions: new Set([`${toolbarId}:split`, `${toolbarId}:inline`]),
  });
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.active.value = true;
    state.category.value = 'general';
    state.rail.collapsed.value = false;
    state.rail.overlay.value = false;
    state.rail.size.value = 236;
    layout.layout.value = null;
    layout.wrap.value = true;
  });
  return () => {
    view.dispose();
    toolbar();
    reset();
  };
}
