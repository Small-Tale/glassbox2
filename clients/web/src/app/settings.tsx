import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import type { WorkbenchMainToolbar } from '@kerfjs/ui/workbench';
import { effect } from 'kerfjs';

import {
  renderAnalysisSettingsSection,
  wireAnalysisSettingsDialog,
} from '../components/settings/analysis-settings-dialog.js';
import { createAnalysisSettingsState } from '../components/settings/analysis-settings-state.js';
import { AppearanceChoices, wireAppearanceChoices } from '../components/settings/appearance-choices.js';
import { createAppearanceState } from '../components/settings/appearance-state.js';
import { CodeGuidanceSettings } from '../components/settings/code-guidance-settings.js';
import {
  renderPluginRegistrySection,
  wirePluginRegistrySettings,
} from '../components/settings/plugin-registry-settings.js';
import { createPluginRegistryState } from '../components/settings/plugin-registry-state.js';
import { createRendererState } from '../components/settings/renderer-state.js';
import {
  renderSettingsModeButton,
  type SettingsSection,
  SettingsView,
  wireSettingsView,
} from '../components/settings/settings-view.js';
import { createSettingsViewState, settingsActions } from '../components/settings/settings-view-state.js';
import { renderStorageSettingsSection, wireStorageDialog } from '../components/settings/storage-dialog.js';
import { createStorageState } from '../components/settings/storage-state.js';

export function createSettingsRuntime(
  root: HTMLElement,
  reviewModeActions: ReadonlySet<string>,
  inspector?: Parameters<typeof createSettingsViewState>[0],
) {
  const appearance = createAppearanceState();
  const settingsViewId = 'glassbox-settings';
  const settingsView = createSettingsViewState(inspector);
  const rendererId = 'glassbox-renderers';
  const renderers = createRendererState();
  const registry = createPluginRegistryState();
  const storageId = 'glassbox-storage';
  const storageConfirmationId = 'glassbox-storage-confirmation';
  const storage = createStorageState();
  const analysisSettings = createAnalysisSettingsState();
  const analysisSettingsId = 'glassbox-analysis-settings';
  const settingsGroup = (
    <ToolbarControlGroup label="Review Settings" content="icon" single>
      {renderSettingsModeButton(false)}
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
                <AppearanceChoices
                  action={settingsActions.appearance}
                  name="appearance"
                  value={appearance.appearance.value}
                />
              </ListInsetControl>
            </List>
          ),
        };
      case 'ai':
        return renderAnalysisSettingsSection(analysisSettingsId, analysisSettings);
      case 'guidance':
        return { content: <CodeGuidanceSettings id={analysisSettingsId} state={analysisSettings} /> };
      case 'renderers':
        return renderPluginRegistrySection(rendererId, registry, renderers);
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
    if (settingsView.active.value && settingsView.category.value === 'storage' && storage.confirming.value) {
      queueMicrotask(() => {
        const dialog = document.getElementById(storageConfirmationId);
        if (dialog instanceof HTMLDialogElement && !dialog.open) openDialog(dialog);
      });
    }
  });
  const settingsNavigation = wireSettingsView(
    root,
    settingsViewId,
    settingsView,
    (category) => {
      if (category === 'ai') void analysisSettings.refresh();
      if (category === 'guidance') void analysisSettings.refresh(false);
      if (category === 'renderers') {
        void registry.refresh();
        void renderers.refresh();
      }
      if (category === 'storage') {
        storage.confirm(null);
        void storage.refresh(true);
      }
    },
    { reviewModeActions },
  );
  const stopAppearanceChoices = wireAppearanceChoices(
    root,
    settingsActions.appearance,
    (value) => void appearance.choose(value),
  );
  const stopAnalysis = wireAnalysisSettingsDialog(root, analysisSettingsId, analysisSettings);
  const stopRegistry = wirePluginRegistrySettings(root, rendererId, registry, renderers);
  const stopRegistryDraft = effect(() => {
    if (!settingsView.active.value || settingsView.category.value !== 'renderers') registry.close();
  });
  const stopStorage = wireStorageDialog(root, storageId, storage, storageConfirmationId);
  void appearance.load();

  function render(toolbar: Pick<WorkbenchMainToolbar, 'leading' | 'trailing' | 'end'>) {
    if (!settingsView.active.value) return null;
    const storageConfirmation =
      settingsView.category.value === 'storage' && storage.confirming.value
        ? renderStorageSettingsSection(storageId, storage, 'confirmation')
        : null;
    return (
      <>
        <SettingsView id={settingsViewId} state={settingsView} section={selectedSettings()} toolbar={toolbar} />
        {storageConfirmation === null ? null : (
          <DialogSurface
            id={storageConfirmationId}
            label={storageConfirmation.confirmationTitle}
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
    button: () => renderSettingsModeButton(settingsView.active.value),
    group: settingsGroup,
    render,
    dispose() {
      stopAppearanceChoices();
      stopAppearance();
      stopConfirmation();
      settingsNavigation.dispose();
      stopAnalysis();
      stopRegistryDraft();
      stopRegistry();
      stopStorage();
    },
  };
}
