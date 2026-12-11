import '@kerfjs/ui/popup-menu/register';
import '@kerfjs/ui/select/register';

import { Button } from '@kerfjs/ui/button';
import { remify } from '@kerfjs/ui/css-values';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { Form } from '@kerfjs/ui/form';
import { List } from '@kerfjs/ui/list';
import { ListActionRow } from '@kerfjs/ui/list-action-row';
import { ListHeader } from '@kerfjs/ui/list-header';
import { ListItem } from '@kerfjs/ui/list-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { Select } from '@kerfjs/ui/select';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { closeDialog, DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { TextField } from '@kerfjs/ui/text-field';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { wireForms } from '@kerfjs/ui/wire-forms';
import { effect } from 'kerfjs';
import { Ellipsis, Link2, PlugZap, Plus, RefreshCw, Trash2 } from 'lucide';

import { installedPlugins, type PluginRegistryState } from './plugin-registry-state.js';
import { RendererDialog, wireRendererDialog } from './renderer-dialog.js';
import type { RendererState } from './renderer-state.js';

export function PluginRegistrySettings({
  id,
  state,
  legacy,
}: {
  id: string;
  state: PluginRegistryState;
  legacy?: RendererState;
}) {
  const registry = state.registry.value;
  const registrations = installedPlugins(registry);
  const associations = Object.entries(registry?.associations ?? {});
  const draft = state.draft.value;
  const busy = state.busy.value;
  const ready = legacy?.readiness.value;
  const hasLegacy =
    ready !== undefined &&
    ready !== null &&
    [
      ready.renderer.source,
      ...ready.formats.flatMap(({ requirements }) => requirements.map(({ source }) => source)),
    ].some((source) => source === 'settings' || source === 'environment');
  const title =
    draft?.kind === 'registration'
      ? draft.id === undefined
        ? 'Install Plugin'
        : 'Plugin Details'
      : draft?.kind === 'remove'
        ? 'Remove Plugin'
        : draft?.editing === true
          ? 'Edit File Type Association'
          : 'Associate File Type';
  const formId = `${id}-form`;
  const dialogId = `${id}-draft`;
  const command = (name: string, action: string) => ({
    label: name,
    action: `${id}:${action}`,
    tone: 'danger' as const,
    icon: <LucideIcon icon={Trash2} name="trash-2" />,
  });
  return (
    <section class="plugin-registry-settings">
      <List gap>
        {state.error.value === '' ? null : (
          <StateBanner tone="danger" urgency="alert" title="Plugins Unavailable" detail={state.error.value} />
        )}
        {registry === null ? (
          <EmptyState
            title={state.loading.value ? 'Loading Plugins' : 'Plugins Unavailable'}
            busy={state.loading.value}
          />
        ) : (
          <>
            <ListHeader
              label="Installed Plugins"
              inline
              action={`${id}:install`}
              actionLabel="Install Plugin…"
              actionIcon={<LucideIcon icon={Plus} name="plus" />}
            />
            {registrations.length === 0 && !hasLegacy ? (
              <EmptyState title="No Plugins Installed" />
            ) : (
              <List frame landmark="group" ariaLabel="Installed Plugins">
                {registrations.map(([key, plugin]) => (
                  <ListActionRow
                    label={plugin.name}
                    description={plugin.executable}
                    icon={<LucideIcon icon={PlugZap} name="plug-zap" />}
                    action={`${id}:plugin`}
                    rootAttributes={{ 'data-key': key, 'data-plugin-id': key, 'data-plugin-row': id }}
                    trailingMenu={{
                      label: `Actions for ${plugin.name}`,
                      icon: <LucideIcon icon={Ellipsis} name="ellipsis" />,
                      items: [{ ...command('Remove Plugin…', 'remove'), attributes: { 'data-plugin-id': key } }],
                    }}
                  />
                ))}
                {hasLegacy ? (
                  <ListItem
                    label="Legacy Diagram Renderer"
                    icon={<LucideIcon icon={PlugZap} name="plug-zap" />}
                    action={`${id}-legacy:open`}
                  />
                ) : null}
              </List>
            )}
            {registrations.length === 0 ? (
              <ListHeader label="File Type Associations" inline />
            ) : (
              <ListHeader
                label="File Type Associations"
                inline
                action={`${id}:associate`}
                actionLabel="Associate File Type…"
                actionIcon={<LucideIcon icon={Plus} name="plus" />}
              />
            )}
            {associations.length === 0 ? (
              <EmptyState title="No File Type Associations" />
            ) : (
              <List frame landmark="group" ariaLabel="File Type Associations">
                {associations.map(([fileType, key]) => (
                  <ListItem
                    label={fileType}
                    description={registry.registrations[key]?.name ?? ''}
                    icon={<LucideIcon icon={Link2} name="link-2" />}
                    action={`${id}:association`}
                    rootAttributes={{ 'data-key': fileType, 'data-file-type': fileType }}
                  />
                ))}
              </List>
            )}
          </>
        )}
      </List>
      {hasLegacy && legacy !== undefined ? <RendererDialog id={`${id}-legacy`} state={legacy} explicitOnly /> : null}
      {draft === null ? null : (
        <DialogSurface
          id={dialogId}
          label={title}
          alert={draft.kind === 'remove'}
          preferredWidth={remify(480)}
          viewportGutter={remify(16)}
          rootAttributes={{ 'data-key': dialogId }}
          footer={
            <Row gap="xs" hAlign="space-between" wrap>
              <Button action={`${id}:cancel`} disabled={busy} emphasis="plain">
                Cancel
              </Button>
              <Row gap="xs" wrap>
                {draft.kind === 'association' && draft.editing ? (
                  <Button emphasis="plain" tone="danger" action={`${id}:clear`} disabled={busy}>
                    Clear Association
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  form={formId}
                  emphasis="primary"
                  tone={draft.kind === 'remove' ? 'danger' : undefined}
                  disabled={
                    busy ||
                    (draft.kind === 'registration'
                      ? draft.name.trim() === '' || draft.executable.trim() === ''
                      : draft.kind === 'association' && draft.fileType.trim() === '')
                  }
                >
                  {draft.kind === 'registration'
                    ? draft.id === undefined
                      ? 'Install'
                      : 'Save'
                    : draft.kind === 'remove'
                      ? 'Remove'
                      : 'Associate'}
                </Button>
              </Row>
            </Row>
          }
        >
          <Form id={formId}>
            <List gap="xs">
              {state.draftError.value === '' ? null : (
                <StateBanner
                  tone="danger"
                  urgency="alert"
                  title="Plugin Settings Error"
                  detail={state.draftError.value}
                />
              )}
              {draft.kind === 'registration' ? (
                <>
                  <TextField label="Plugin Name" name={`${id}:name`} value={draft.name} disabled={busy} />
                  <TextField
                    label="Executable Path"
                    name={`${id}:executable`}
                    value={draft.executable}
                    disabled={busy}
                    spellcheck={false}
                  />
                  {registry?.choose !== true ? null : (
                    <Button emphasis="link" action={`${id}:pick`} disabled={busy}>
                      Choose Executable…
                    </Button>
                  )}
                </>
              ) : draft.kind === 'association' ? (
                <>
                  <TextField
                    label="File Extension or MIME Type"
                    name={`${id}:fileType`}
                    value={draft.fileType}
                    readOnly={draft.editing}
                    placeholder=".psd"
                    disabled={busy}
                    spellcheck={false}
                  />
                  <Select
                    label="Plugin"
                    name={`${id}:renderer`}
                    choices={registrations.map(([value, plugin]) => ({ value, label: plugin.name }))}
                    value={draft.renderer}
                    disabled={busy}
                  />
                  {registry?.associations[draft.fileType.trim().toLowerCase()] === undefined ? null : (
                    <Text tone="quiet">
                      Currently associated with{' '}
                      {registry.registrations[registry.associations[draft.fileType.trim().toLowerCase()] ?? '']?.name}.
                    </Text>
                  )}
                </>
              ) : (
                <Text>{`Remove ${draft.name} and its file type associations?`}</Text>
              )}
            </List>
          </Form>
        </DialogSurface>
      )}
    </section>
  );
}

export function renderPluginRegistrySection(id: string, state: PluginRegistryState, legacy: RendererState) {
  return {
    content: <PluginRegistrySettings id={id} state={state} legacy={legacy} />,
    headerActions: (
      <ToolbarControlGroup appearance="borderless" single>
        <ToolbarButton
          action={`${id}:refresh`}
          ariaLabel="Check Again"
          icon={<LucideIcon icon={RefreshCw} name="refresh-cw" />}
          disabled={state.loading.value}
        />
      </ToolbarControlGroup>
    ),
  };
}

export function wirePluginRegistrySettings(
  root: HTMLElement,
  id: string,
  state: PluginRegistryState,
  legacy?: RendererState,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialogId = `${id}-draft`;
  const stopForms = wireForms(root);
  const stopLegacy = legacy === undefined ? undefined : wireRendererDialog(root, `${id}-legacy`, legacy);
  const stop = effect(() => {
    if (state.draft.value === null) return;
    queueMicrotask(() => {
      const dialog = root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(dialogId)}`);
      if (dialog !== null && !dialog.open) openDialog(dialog);
    });
  });
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('[data-action]');
      const action = target?.dataset.action;
      if (action === undefined) return;
      const key = event.target.closest<HTMLElement>('[data-plugin-id]')?.dataset.pluginId;
      switch (action) {
        case `${id}:refresh`:
          void state.refresh();
          if (legacy !== undefined) void legacy.refresh();
          break;
        case `${id}:install`:
          state.access();
          break;
        case `${id}:plugin`:
          if (key !== undefined) state.access(key);
          break;
        case `${id}:associate`:
          state.association();
          break;
        case `${id}:association`: {
          const fileType = event.target.closest<HTMLElement>('[data-file-type]')?.dataset.fileType;
          if (fileType !== undefined) state.association(fileType);
          break;
        }
        case `${id}:remove`:
          if (key !== undefined) state.remove(key);
          break;
        case `${id}:pick`:
          void state.choose();
          break;
        case `${id}:clear`:
          void state.submit(true);
          break;
        case `${id}:cancel`: {
          const dialog = root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(dialogId)}`);
          if (dialog !== null) closeDialog(dialog);
          state.close();
          break;
        }
      }
    },
    { signal },
  );
  root.addEventListener(
    'input',
    (event) => {
      if (!(event.target instanceof HTMLInputElement) || !event.target.name.startsWith(`${id}:`)) return;
      state.update(event.target.name.slice(id.length + 1), event.target.value);
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.getAttribute('name') === `${id}:renderer` &&
        'value' in target &&
        typeof target.value === 'string'
      ) {
        state.update('renderer', target.value);
      }
    },
    { signal },
  );
  root.addEventListener(
    'submit',
    (event) => {
      if (!(event.target instanceof HTMLFormElement) || event.target.id !== `${id}-form`) return;
      event.preventDefault();
      void state.submit();
    },
    { signal },
  );
  root.addEventListener(
    'kui-request-close',
    (event) => {
      if (!(event.target instanceof HTMLDialogElement) || event.target.id !== dialogId) return;
      if (state.busy.peek()) event.preventDefault();
      else state.close();
    },
    { signal },
  );
  root.addEventListener(
    'contextmenu',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const row = event.target.closest<HTMLElement>('[data-plugin-row]');
      if (row?.dataset.pluginRow !== id) return;
      const menu = row.querySelector<HTMLElement>('[aria-haspopup="menu"]');
      if (menu === null) return;
      event.preventDefault();
      menu.click();
    },
    { signal },
  );
  return () => {
    stop();
    stopForms();
    stopLegacy?.();
    controller.abort();
  };
}
