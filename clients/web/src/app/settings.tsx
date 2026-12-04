import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { RadioGroup } from '@kerfjs/ui/radio-group';
import { DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { effect } from 'kerfjs';
import { Settings } from 'lucide';

import {
  renderAnalysisSettingsSection,
  wireAnalysisSettingsDialog,
} from '../components/settings/analysis-settings-dialog.js';
import { createAnalysisSettingsState } from '../components/settings/analysis-settings-state.js';
import { createAppearanceState, isAppearance } from '../components/settings/appearance-state.js';
import { renderRendererSettingsSection, wireRendererDialog } from '../components/settings/renderer-dialog.js';
import { createRendererState } from '../components/settings/renderer-state.js';
import { type SettingsSection, SettingsView, wireSettingsView } from '../components/settings/settings-view.js';
import { createSettingsViewState, settingsActions } from '../components/settings/settings-view-state.js';
import { renderStorageSettingsSection, wireStorageDialog } from '../components/settings/storage-dialog.js';
import { createStorageState } from '../components/settings/storage-state.js';

export function createSettingsRuntime(root: HTMLElement) {
  const controller = new AbortController();
  const appearance = createAppearanceState();
  const settingsViewId = 'glassbox-settings';
  const settingsView = createSettingsViewState();
  const rendererId = 'glassbox-renderers';
  const renderers = createRendererState();
  const storageId = 'glassbox-storage';
  const storageConfirmationId = 'glassbox-storage-confirmation';
  const storage = createStorageState();
  const analysisSettings = createAnalysisSettingsState();
  const analysisSettingsId = 'glassbox-analysis-settings';
  const settingsButton = (
    <ToolbarButton
      action={settingsActions.open}
      ariaLabel="Settings"
      icon={<LucideIcon icon={Settings} name="settings" />}
    />
  );
  const settingsGroup = (
    <ToolbarControlGroup label="Review Settings" content="icon" single>
      {settingsButton}
    </ToolbarControlGroup>
  );

  function selectedSettings(): SettingsSection {
    switch (settingsView.category.value) {
      case 'general':
        return {
          content: (
            <List gap>
              <ListHeader label="Appearance" />
              {appearance.status.value === '' ? null : <Text role="status">{appearance.status.value}</Text>}
              <ListInsetControl>
                <RadioGroup
                  action={settingsActions.appearance}
                  ariaLabel="Color Scheme"
                  name="appearance"
                  choices={[
                    { label: 'System', value: 'system' },
                    { label: 'Light', value: 'light' },
                    { label: 'Dark', value: 'dark' },
                  ]}
                  value={appearance.appearance.value}
                />
              </ListInsetControl>
            </List>
          ),
        };
      case 'ai':
        return renderAnalysisSettingsSection(analysisSettingsId, analysisSettings);
      case 'renderers':
        return renderRendererSettingsSection(rendererId, renderers);
      case 'storage':
        return renderStorageSettingsSection(storageId, storage, 'settings');
    }
  }
  const stopAppearance = effect(() => {
    const preference = appearance.appearance.value;
    if (preference === 'system') delete document.documentElement.dataset.kuiScheme;
    else document.documentElement.dataset.kuiScheme = preference;
  });
  const stopConfirmation = effect(() => {
    if (settingsView.active.value && settingsView.category.value === 'storage' && storage.scope.value !== null) {
      queueMicrotask(() => {
        const dialog = document.getElementById(storageConfirmationId);
        if (dialog instanceof HTMLDialogElement && !dialog.open) openDialog(dialog);
      });
    }
  });
  let sectionVisit = 0;
  const settingsNavigation = wireSettingsView(root, settingsViewId, settingsView, (category) => {
    sectionVisit++;
    if (category === 'ai' && analysisSettings.pending.value !== 'save') void analysisSettings.refresh();
    if (category === 'renderers') void renderers.refresh();
    if (category === 'storage') {
      storage.confirm(null);
      void storage.refresh();
    }
  });
  root.addEventListener(
    'change',
    (event) => {
      const input = event.target;
      if (
        input instanceof HTMLInputElement &&
        input.dataset.action === settingsActions.appearance &&
        input.checked &&
        isAppearance(input.value)
      ) {
        void appearance.choose(input.value);
      }
    },
    { signal: controller.signal },
  );
  const stopAnalysis = wireAnalysisSettingsDialog(root, analysisSettingsId, analysisSettings, () => {
    const startedVisit = sectionVisit;
    return () => {
      if (sectionVisit === startedVisit && settingsView.category.value === 'ai') settingsNavigation.close();
    };
  });
  const stopRenderers = wireRendererDialog(root, rendererId, renderers);
  const stopStorage = wireStorageDialog(root, storageId, storage, storageConfirmationId);
  void appearance.load();

  function render() {
    if (!settingsView.active.value) return null;
    const scope = settingsView.category.value === 'storage' ? storage.scope.value : null;
    const storageConfirmation =
      scope === null ? null : renderStorageSettingsSection(storageId, storage, 'confirmation');
    return (
      <>
        <SettingsView id={settingsViewId} state={settingsView} section={selectedSettings()} />
        {storageConfirmation === null ? null : (
          <DialogSurface
            id={storageConfirmationId}
            label={scope?.kind === 'all' ? 'Clear All Saved Reviews?' : 'Clear Saved Project Reviews?'}
            describedBy={`${storageId}-confirmation-details`}
            bodyInset="none"
            alert
            footer={storageConfirmation.footer}
            rootAttributes={{ 'data-key': storageConfirmationId }}
          >
            {storageConfirmation.content}
          </DialogSurface>
        )}
      </>
    );
  }

  return {
    active: settingsView.active,
    button: settingsButton,
    group: settingsGroup,
    render,
    dispose() {
      controller.abort();
      stopAppearance();
      stopConfirmation();
      settingsNavigation.dispose();
      stopAnalysis();
      stopRenderers();
      stopStorage();
    },
  };
}
