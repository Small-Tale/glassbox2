import '@kerfjs/ui/select/register';

import { Button } from '@kerfjs/ui/button';
import { px } from '@kerfjs/ui/css-values';
import { deviceClass } from '@kerfjs/ui/device-class';
import { Disclosure } from '@kerfjs/ui/disclosure';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { ListInsetText } from '@kerfjs/ui/list-inset-text';
import { ListItem } from '@kerfjs/ui/list-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { Select } from '@kerfjs/ui/select';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { TextField } from '@kerfjs/ui/text-field';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { RefreshCw, Trash2 } from 'lucide';

import { copyText } from './copy-text.js';
import { formatBytes, maxRetentionLimit, retentionChoices, type StorageState } from './storage-state.js';

const device = deviceClass();

function count(number: number) {
  return `${number} ${number === 1 ? 'review' : 'reviews'}`;
}

function projectName(project: string) {
  return project.split(/[\\/]/u).filter(Boolean).at(-1) ?? project;
}

export function renderStorageSettingsSection(
  id: string,
  state: StorageState,
  layout: 'dialog' | 'settings' | 'confirmation' = 'dialog',
) {
  const usage = state.usage.value;
  const scope = layout === 'settings' ? null : state.scope.value;
  const report = state.report.value;
  const deleting = state.deleting.value;
  const loading = state.loading.value;
  const error = state.error.value;
  const pendingPolicy = layout === 'settings' ? null : state.pendingPolicy.value;
  const confirming = scope !== null || pendingPolicy !== null;
  const retentionKind = state.retentionKind.value;
  const confirmationTitle =
    pendingPolicy !== null
      ? 'Apply Automatic Retention?'
      : scope?.kind === 'all'
        ? 'Clear All Saved Reviews?'
        : 'Clear Saved Project Reviews?';
  const headerActions = confirming ? undefined : (
    <ToolbarControlGroup appearance="borderless" single>
      <ToolbarButton
        action={`${id}:refresh`}
        ariaLabel="Refresh"
        icon={<LucideIcon icon={RefreshCw} name="refresh-cw" />}
        disabled={loading}
      />
    </ToolbarControlGroup>
  );
  const footer = confirming ? (
    <>
      <Button action={`${id}:cancel`} emphasis="secondary" disabled={deleting}>
        Cancel
      </Button>
      <Button
        action={`${id}:${pendingPolicy === null ? 'delete' : 'confirm-retention'}`}
        tone="danger"
        loading={deleting}
        disabled={deleting}
      >
        {pendingPolicy === null ? 'Clear Saved Reviews' : 'Apply Retention'}
      </Button>
    </>
  ) : undefined;
  const content = (
    <List gap>
      {error === '' ? null : <StateBanner tone="danger" urgency="alert" title="Review Storage Error" detail={error} />}
      {confirming ? (
        <>
          {layout === 'confirmation' ? null : <ListHeader label={confirmationTitle} />}
          {scope?.kind === 'project' ? (
            <ListInsetText>
              <Text weight="strong" wrap="anywhere" flush>
                {projectName(scope.project)}
              </Text>
              <Text tone="quiet" size="compact" wrap="anywhere" flush>
                {scope.project}
              </Text>
            </ListInsetText>
          ) : null}
          <Text id={`${id}-confirmation-details`} controlMargins="rl">
            {pendingPolicy === null
              ? 'Copied AI instructions for deleted reviews will stop working. Reviews open in Glassbox are kept.'
              : 'This can delete existing saved reviews. Copied AI instructions for deleted reviews will stop working. Open reviews are kept while they are open.'}
          </Text>
        </>
      ) : (
        <>
          <ListHeader label="Saved Reviews" />
          {usage === null ? (
            <EmptyState
              busy={loading}
              title={loading ? 'Loading Storage' : 'Storage Unavailable'}
              detail={loading ? undefined : 'Storage usage could not be read.'}
            />
          ) : (
            <>
              <Row hAlign="full" vAlign="middle" textInsets="rl">
                <Text weight="strong" flush>{`${formatBytes(usage.bytes)} · ${count(usage.bundles)}`}</Text>
                <Button action={`${id}:all`} tone="danger" emphasis="plain" disabled={loading || usage.bundles === 0}>
                  Clear All
                </Button>
              </Row>
            </>
          )}
          {usage === null ? null : (
            <>
              <ListHeader label="Retention" />
              <ListInsetControl>
                <Select
                  label="Keep Saved Reviews"
                  name={`${id}-retention-kind`}
                  value={retentionKind}
                  choices={retentionChoices}
                  disabled={deleting || loading}
                />
              </ListInsetControl>
              {retentionKind === 'until_cleared' ? null : (
                <ListInsetControl>
                  <TextField
                    name={`${id}-retention-limit`}
                    label={retentionKind === 'count' ? 'Number of Reviews' : 'Number of Days'}
                    type="number"
                    min={1}
                    max={maxRetentionLimit}
                    step={1}
                    value={state.retentionLimit.value}
                    disabled={deleting || loading}
                    required
                  />
                </ListInsetControl>
              )}
              <ListInsetControl>
                <Button action={`${id}:request-retention`} disabled={!state.canApply.value || loading || deleting}>
                  {retentionKind === 'until_cleared' ? 'Apply Retention' : 'Apply Retention…'}
                </Button>
              </ListInsetControl>
            </>
          )}
          {usage !== null && usage.projects.length > 0 ? (
            <>
              <ListHeader label="By Project" />
              {usage.projects.map(({ project, bytes, bundles }) =>
                project === null ? (
                  <ListInsetText>
                    <Text weight="strong" flush>
                      Unassigned
                    </Text>
                    <Text tone="quiet" size="compact" flush>
                      {`${formatBytes(bytes)} · ${count(bundles)}`}
                    </Text>
                  </ListInsetText>
                ) : (
                  <ListItem
                    action={`${id}:project`}
                    icon={<LucideIcon icon={Trash2} name="trash-2" />}
                    label={projectName(project)}
                    status={`${formatBytes(bytes)} · ${count(bundles)}`}
                    accessibleLabel={`Clear ${projectName(project)}`}
                    disabled={loading}
                    multiline
                    rootAttributes={{ 'data-storage-project': project }}
                  />
                ),
              )}
              <Disclosure title="Project locations" size="compact" appearance="plain">
                {usage.projects.map(({ project }) =>
                  project === null ? null : (
                    <>
                      <Text weight="strong" size="compact" wrap="anywhere" controlMargins="rl">
                        {projectName(project)}
                      </Text>
                      <Text size="compact" font="monospace" wrap="anywhere" controlMargins="rl">
                        {project}
                      </Text>
                      <Button
                        action={`${id}:copy`}
                        emphasis="plain"
                        size="compact"
                        ariaLabel={`Copy Path of ${projectName(project)}`}
                        rootAttributes={{ 'data-copy-value': project }}
                      >
                        Copy Path
                      </Button>
                    </>
                  ),
                )}
                {state.copied.value === '' ? null : (
                  <Text role="status" tone="quiet" size="compact" controlMargins="rl">
                    {state.copied.value}
                  </Text>
                )}
              </Disclosure>
            </>
          ) : null}
        </>
      )}
      {report === null || confirming ? null : (
        <>
          <StateBanner
            tone="success"
            title={state.retentionApplied.value ? 'Retention Updated' : `Removed ${count(report.removed_bundles)}`}
            detail={
              state.retentionApplied.value
                ? report.removed_bundles === 0
                  ? undefined
                  : `Removed ${count(report.removed_bundles)} and reclaimed ${formatBytes(report.reclaimed_bytes)}.`
                : `Reclaimed ${formatBytes(report.reclaimed_bytes)}.`
            }
          />
          {report.active_bundles > 0 ? (
            <StateBanner
              tone="info"
              title="Open Reviews Kept"
              detail={`Kept ${count(report.active_bundles)} open in Glassbox.`}
            />
          ) : null}
          {report.problems.length > 0 ? (
            <>
              <StateBanner
                tone="warning"
                urgency="alert"
                title="Some Reviews Could Not Be Cleared"
                detail="Run cleanup again to retry."
              />
              {report.problems.map(({ bundle, message }) => (
                <ListInsetText>
                  <Text size="compact" wrap="anywhere" flush>{`${bundle} · ${message}`}</Text>
                </ListInsetText>
              ))}
            </>
          ) : null}
        </>
      )}
    </List>
  );
  return { content, headerActions, footer, confirmationTitle };
}

export function StorageDialog({
  id,
  state,
  embedded = false,
}: {
  id: string;
  state: StorageState;
  embedded?: boolean;
}) {
  const section = renderStorageSettingsSection(id, state);
  return (
    <DialogSurface
      id={id}
      className="feedback-storage"
      label="Review Storage"
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(580)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id }}
      headerActions={section.headerActions}
      footer={section.footer}
    >
      {section.content}
    </DialogSurface>
  );
}

export function wireStorageDialog(root: HTMLElement, id: string, state: StorageState, confirmationId?: string) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>('[data-action]');
      const action = button?.dataset.action;
      if (action === `${id}:open`) {
        const modal = dialog();
        if (modal === null) return;
        state.confirm(null);
        void state.refresh(true);
        openDialog(modal);
      }
      if (action === `${id}:refresh`) void state.refresh();
      if (action === `${id}:all`) state.confirm({ kind: 'all' });
      if (action === `${id}:project`) {
        const project = event.target.closest<HTMLElement>('[data-storage-project]')?.dataset.storageProject;
        if (project !== undefined) state.confirm({ kind: 'project', project });
      }
      if (action === `${id}:copy`) {
        const value = event.target.closest<HTMLElement>('[data-copy-value]')?.dataset.copyValue;
        if (value !== undefined) void copyText(value).then((message) => (state.copied.value = message));
      }
      if (action === `${id}:cancel`) state.confirm(null);
      if (action === `${id}:delete`) void state.clear();
      if (action === `${id}:request-retention`) void state.applyPolicy();
      if (action === `${id}:confirm-retention`) void state.applyPolicy(true);
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.tagName === 'KUI-SELECT' &&
        target.getAttribute('name') === `${id}-retention-kind` &&
        'value' in target &&
        typeof target.value === 'string'
      ) {
        state.chooseRetention(target.value);
      }
    },
    { signal },
  );
  root.addEventListener(
    'input',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.name === `${id}-retention-limit`) {
        state.retentionLimit.value = target.value;
      }
    },
    { signal },
  );
  root.addEventListener(
    'kui-request-close',
    (event) => {
      if (event.target instanceof HTMLDialogElement && event.target.id === confirmationId) {
        if (!state.deleting.value) state.confirm(null);
        else event.preventDefault();
        return;
      }
      if (event.target === dialog() && state.deleting.value) event.preventDefault();
    },
    { signal },
  );
  return () => {
    controller.abort();
  };
}
