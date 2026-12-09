import '@kerfjs/ui/select/register';

import { Button } from '@kerfjs/ui/button';
import { CheckboxGroup } from '@kerfjs/ui/checkbox-group';
import { px } from '@kerfjs/ui/css-values';
import { deviceClass } from '@kerfjs/ui/device-class';
import { Disclosure } from '@kerfjs/ui/disclosure';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { ListItem } from '@kerfjs/ui/list-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { Select } from '@kerfjs/ui/select';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { closeDialog, DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { Copy, RefreshCw } from 'lucide';

import { type AnalysisSettingsState, guidanceTopics } from './analysis-settings-state.js';
import { copyText } from './copy-text.js';

const device = deviceClass();

export function renderAnalysisSettingsSection(id: string, state: AnalysisSettingsState) {
  const view = state.view.value;
  const draft = state.draft.value;
  const pending = state.pending.value;
  const models = state.models.value ?? [];
  const approved = view?.providers.find((provider) => provider.id === draft.provider);
  const saving = pending === 'save';
  const modelChoices = models.includes(draft.model ?? '') || draft.model === null ? models : [draft.model, ...models];
  const unavailable = draft.provider !== null && approved === undefined;
  const backups = draft.backup_providers ?? [];
  const backupChoices =
    view === null || draft.provider === null
      ? []
      : [
          ...view.providers
            .filter(({ id: value }) => value !== draft.provider)
            .map(({ id: value, name: label }) => {
              const position = backups.indexOf(value);
              return position < 0 ? { value, label } : { value, label, hint: `Backup ${position + 1}` };
            }),
          ...backups
            .filter((id) => !view.providers.some((provider) => provider.id === id))
            .map((value) => ({ value, label: 'Unavailable Backup' })),
        ];
  const footer = (
    <>
      <Button action={`${id}:cancel`} emphasis="secondary" disabled={saving}>
        Cancel
      </Button>
      <Button action={`${id}:save`} loading={saving} disabled={pending !== null || view === null || unavailable}>
        Save
      </Button>
    </>
  );
  const content = (
    <List gap rootAttributes={{ 'data-analysis-settings': id }}>
      {state.error.value === '' ? null : (
        <StateBanner tone="danger" urgency="alert" title="AI Settings Error" detail={state.error.value} />
      )}
      {pending === 'settings' ? <EmptyState busy title="Loading AI Settings" /> : null}
      {view === null ? null : (
        <>
          <ListInsetControl>
            <Select
              name="analysis-provider"
              label="Default Provider"
              value={draft.provider ?? ''}
              disabled={saving}
              choices={[
                { value: '', label: 'Disabled' },
                ...view.providers.map(({ id, name }) => ({ value: id, label: name })),
                ...(unavailable
                  ? [{ value: draft.provider ?? '', label: 'Unavailable Provider', disabled: true }]
                  : []),
              ]}
            />
          </ListInsetControl>
          {view.provider_setup === 'unconfigured' ? (
            <Text tone="quiet" controlMargins="rl">
              No supported AI tool is installed on this computer. Install Claude Code, then reopen AI Settings.
            </Text>
          ) : null}
          {view.provider_setup === 'not_found' ? (
            <Text tone="quiet" controlMargins="rl">
              The host could not find a configured AI provider. Check the provider installation and host launch
              settings.
            </Text>
          ) : null}
          {approved === undefined ? null : (
            <>
              <ListHeader label="Provider Data Destination" />
              <Text controlMargins="rl">
                Glassbox sends text diffs to the default provider only when you start an analysis. An enabled backup can
                receive the same diffs if the default provider is unavailable.
              </Text>
              <Disclosure title="Where this provider runs" size="compact" appearance="plain">
                <Row vAlign="middle">
                  <Text size="compact" font="monospace" wrap="anywhere" flush>
                    {approved.executable}
                  </Text>
                  <Button
                    action={`${id}:copy`}
                    ariaLabel="Copy Path"
                    icon={<LucideIcon icon={Copy} name="copy" />}
                    emphasis="plain"
                    size="compact"
                    rootAttributes={{ 'data-copy-value': approved.executable }}
                  />
                </Row>
                {state.copied.value === '' ? null : (
                  <Text role="status" tone="quiet" size="compact" flush>
                    {state.copied.value}
                  </Text>
                )}
              </Disclosure>
              <ListInsetControl>
                <Select
                  name="analysis-model"
                  label="Model"
                  value={draft.model ?? ''}
                  disabled={saving || pending === 'models'}
                  choices={[
                    { value: '', label: 'Provider Default' },
                    ...modelChoices.map((model) => ({ value: model, label: model })),
                  ]}
                />
              </ListInsetControl>
              <ListItem
                action={`${id}:models`}
                icon={<LucideIcon icon={RefreshCw} name="refresh-cw" />}
                label="Load Models"
                busy={pending === 'models'}
                disabled={pending !== null}
              />
              {state.models.value?.length === 0 ? (
                <Text tone="quiet" controlMargins="rl">
                  The provider reported no available models.
                </Text>
              ) : null}
            </>
          )}
          {backupChoices.length === 0 ? null : (
            <ListInsetControl>
              <CheckboxGroup
                label="Backup Providers"
                name="analysis-backup"
                appearance="list-row"
                choices={backupChoices}
                value={backups}
                disabled={saving}
                hint="Glassbox tries backups in the order you select them."
              />
            </ListInsetControl>
          )}
          <ListInsetControl>
            <CheckboxGroup
              name="analysis-topic"
              label="Code Guidance Topics"
              appearance="list-row"
              choices={guidanceTopics.map(({ label, value }) => ({ label, value }))}
              value={draft.guidance_topics}
              disabled={saving}
            />
          </ListInsetControl>
        </>
      )}
    </List>
  );
  return { content, footer };
}

export function AnalysisSettingsDialog({
  id,
  state,
  embedded = false,
}: {
  id: string;
  state: AnalysisSettingsState;
  embedded?: boolean;
}) {
  const section = renderAnalysisSettingsSection(id, state);
  return (
    <DialogSurface
      id={id}
      className="analysis-settings"
      label="AI Settings"
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(560)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id, 'data-analysis-settings': id }}
      footer={section.footer}
    >
      {section.content}
    </DialogSurface>
  );
}

export function wireAnalysisSettingsDialog(
  root: HTMLElement,
  id: string,
  state: AnalysisSettingsState,
  capturePageClose?: () => () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLElement>('[data-action]')?.dataset.action;
      const modal = dialog();
      const close =
        modal === null
          ? capturePageClose?.()
          : () => {
              closeDialog(modal);
            };
      if (action === `${id}:open` && modal !== null) {
        void state.refresh();
        openDialog(modal);
      }
      if (action === `${id}:cancel` && state.pending.value !== 'save') close?.();
      if (action === `${id}:models`) void state.loadModels();
      if (action === `${id}:copy`) {
        const value = event.target.closest<HTMLElement>('[data-copy-value]')?.dataset.copyValue;
        if (value !== undefined) void copyText(value).then((message) => (state.copied.value = message));
      }
      if (action === `${id}:save`) {
        void state.save().then((saved) => {
          if (saved) close?.();
        });
      }
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (event) => {
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.closest<HTMLElement>('[data-analysis-settings]')?.dataset.analysisSettings !== id
      )
        return;
      if (target instanceof HTMLInputElement && target.name === 'analysis-backup') {
        state.chooseBackup(target.value, target.checked);
        return;
      }
      if (target instanceof HTMLInputElement && target.name === 'analysis-topic') {
        state.chooseTopic(target.value, target.checked);
      }
      if (target.tagName !== 'KUI-SELECT' || !('value' in target) || typeof target.value !== 'string') return;
      const value = target.value || null;
      if (target.getAttribute('name') === 'analysis-provider') state.chooseProvider(value);
      if (target.getAttribute('name') === 'analysis-model') state.chooseModel(value);
    },
    { signal },
  );
  root.addEventListener(
    'kui-request-close',
    (event) => {
      if (event.target === dialog() && state.pending.value === 'save') event.preventDefault();
    },
    { signal },
  );
  return () => {
    controller.abort();
  };
}
