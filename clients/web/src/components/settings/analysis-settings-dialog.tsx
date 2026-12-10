import '@kerfjs/ui/popup-menu/register';
import '@kerfjs/ui/select/register';

import { Button } from '@kerfjs/ui/button';
import { px, remify } from '@kerfjs/ui/css-values';
import { deviceClass } from '@kerfjs/ui/device-class';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { Grid } from '@kerfjs/ui/grid';
import { List } from '@kerfjs/ui/list';
import { ListActionRow } from '@kerfjs/ui/list-action-row';
import { ListHeader } from '@kerfjs/ui/list-header';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { RadioGroup } from '@kerfjs/ui/radio-group';
import { Row } from '@kerfjs/ui/row';
import { Select } from '@kerfjs/ui/select';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { closeDialog, DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { wireListReorder } from '@kerfjs/ui/wire-list-reorder';
import { effect } from 'kerfjs';
import { Bot, Brain, Ellipsis, Gauge, Plus, Trash2 } from 'lucide';

import { type AnalysisSettingsState, effortFor, modelFor } from './analysis-settings-state.js';
import { effortGaugeIcon } from './effort-gauge-icon.js';

const device = deviceClass();
/** Every field shares one responsive column track, as in Hot Sheet 2's AI tools page. */
const fieldColumn = remify(224);
const modelName = 'analysis-model:';
const effortName = 'analysis-effort:';

/**
 * The AI Tools page, copied from Hot Sheet 2's AI tools page (GB2-PRF4V6): the default provider, ordered backups,
 * then every detected provider's own model.
 */
export function renderAnalysisSettingsSection(id: string, state: AnalysisSettingsState) {
  const view = state.view.value;
  const draft = state.draft.value;
  const pending = state.pending.value;
  const approved = view?.providers.find((provider) => provider.id === draft.provider);
  const unavailable = draft.provider !== null && approved === undefined;
  const backups = draft.backup_providers ?? [];
  const candidates = state.backupCandidates();
  const name = (provider: string) =>
    view?.providers.find((item) => item.id === provider)?.name ?? 'Unavailable Provider';
  const choice = state.backupChoice.value;
  const rank = (provider: string) =>
    provider === draft.provider ? -1 : backups.includes(provider) ? backups.indexOf(provider) : backups.length;
  const content = (
    <List gap="l" rootAttributes={{ 'data-analysis-settings': id }}>
      {state.error.value === '' ? null : (
        <StateBanner tone="danger" urgency="alert" title="AI Tools Error" detail={state.error.value} />
      )}
      {pending === 'settings' ? <EmptyState busy title="Loading AI Tools" /> : null}
      {view === null ? null : (
        <>
          <Text tone="quiet">Each provider keeps its own model.</Text>
          <Grid minColumnWidth={fieldColumn} autoFill>
            <Select
              name="analysis-provider"
              label="Default AI Provider"
              hint="Glassbox sends text diffs to this provider only when you start an analysis."
              value={draft.provider ?? ''}
              choices={[
                { value: '', label: 'Disabled' },
                ...view.providers.map(({ id: value, name: label }) => ({
                  value,
                  label,
                  icon: Bot,
                  iconName: 'bot',
                })),
                ...(unavailable
                  ? [{ value: draft.provider ?? '', label: 'Unavailable Provider', disabled: true }]
                  : []),
              ]}
            />
          </Grid>
          {view.provider_setup === 'unconfigured' ? (
            <Text tone="quiet">
              No supported AI tool is installed on this computer. Install Claude Code, Codex, OpenCode or Antigravity,
              then reopen AI Tools.
            </Text>
          ) : null}
          {view.provider_setup === 'not_found' ? (
            <Text tone="quiet">
              The host could not find a configured AI provider. Check the provider installation and host launch
              settings.
            </Text>
          ) : null}
          {/* GB2-F92J49: with no backup chosen and no other provider to add, the section offers nothing. */}
          {approved === undefined || (backups.length === 0 && candidates.length === 0) ? null : (
            <section>
              <List gap="xs">
                {candidates.length > 0 ? (
                  <ListHeader
                    label="Backup AI Providers"
                    headingLevel={3}
                    inline
                    action={`${id}:add-backup`}
                    actionLabel="Add Backup Provider…"
                    actionIcon={<LucideIcon icon={Plus} name="plus" />}
                  />
                ) : (
                  <ListHeader label="Backup AI Providers" headingLevel={3} inline />
                )}
                <Text tone="quiet">
                  Glassbox tries these in order if an earlier provider cannot finish. They receive the same diffs.
                </Text>
                {backups.length === 0 ? null : (
                  <List
                    frame
                    surface="base"
                    landmark="group"
                    ariaLabel="Backup AI Providers"
                    rootAttributes={{ 'data-list-id': `${id}-backups` }}
                  >
                    {backups.map((backup) => (
                      <ListActionRow
                        label={name(backup)}
                        icon={<LucideIcon icon={Bot} name="bot" />}
                        // The row's own activation opens its "…" menu: Remove is its only command.
                        action={`${id}:backup-menu`}
                        itemId={backup}
                        draggable={backups.length > 1}
                        rootAttributes={{ 'data-analysis-backup': backup }}
                        trailingMenu={{
                          label: `Actions for ${name(backup)}`,
                          icon: <LucideIcon icon={Ellipsis} name="ellipsis" />,
                          items: [
                            {
                              label: 'Remove',
                              action: `${id}:remove-backup`,
                              tone: 'danger',
                              icon: <LucideIcon icon={Trash2} name="trash-2" />,
                              attributes: { 'data-provider': backup },
                            },
                          ],
                        }}
                      />
                    ))}
                  </List>
                )}
              </List>
            </section>
          )}
          {[...view.providers]
            // The default first, then the backups in the order Glassbox tries them, then the rest.
            .sort((left, right) => rank(left.id) - rank(right.id))
            .map((provider) => {
              const listed = state.models.value[provider.id] ?? [];
              const saved = modelFor(draft, provider.id);
              const choices = saved === null || listed.includes(saved) ? listed : [saved, ...listed];
              const efforts = state.effortLevels(provider.id);
              const effort = effortFor(draft, provider.id);
              return (
                <section aria-label={`${provider.name} Defaults`} data-analysis-provider={provider.id}>
                  <List gap="xs">
                    <Text variant="h3" size="compact">
                      {provider.id === draft.provider ? `${provider.name} (default)` : provider.name}
                    </Text>
                    <Grid minColumnWidth={fieldColumn} autoFill gap="m">
                      <Select
                        name={`${modelName}${provider.id}`}
                        label="Model"
                        value={saved ?? ''}
                        disabled={state.loadingModels.value.has(provider.id)}
                        choices={[
                          { value: '', label: 'Provider Default', icon: Brain, iconName: 'brain' },
                          ...choices.map((model) => ({ value: model, label: model, icon: Brain, iconName: 'brain' })),
                        ]}
                      />
                      {/* GB2-04KFSP: the levels the chosen model declares, as in Hot Sheet 2. */}
                      <Select
                        name={`${effortName}${provider.id}`}
                        label="Effort"
                        value={effort !== null && efforts.includes(effort) ? effort : ''}
                        disabled={efforts.length === 0}
                        choices={[
                          { value: '', label: 'Provider Default', icon: Gauge, iconName: 'gauge' },
                          ...efforts.map((level) => ({
                            value: level,
                            label: level,
                            icon: effortGaugeIcon(level),
                            iconName: 'gauge',
                          })),
                        ]}
                      />
                    </Grid>
                  </List>
                </section>
              );
            })}
          {choice === null ? null : (
            <DialogSurface
              id={`${id}-add-backup`}
              label="Add Backup Provider"
              preferredWidth={remify(480)}
              viewportGutter={remify(16)}
              rootAttributes={{ 'data-key': `${id}-add-backup` }}
              footer={
                <Row gap="xs" hAlign="right" wrap>
                  <Button emphasis="plain" action={`${id}:add-backup-cancel`}>
                    Cancel
                  </Button>
                  <Button
                    emphasis="primary"
                    action={`${id}:add-backup-confirm`}
                    rootAttributes={{ 'data-provider': choice }}
                  >
                    Add Provider
                  </Button>
                </Row>
              }
            >
              <RadioGroup
                name={`${id}-backup-choice`}
                label="Provider"
                value={choice}
                choices={candidates.map(({ id: value, name: label }) => ({ value, label }))}
              />
            </DialogSurface>
          )}
        </>
      )}
    </List>
  );
  return { content };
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
      label="AI Tools"
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(560)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id, 'data-analysis-settings': id }}
    >
      {section.content}
    </DialogSurface>
  );
}

/** Wires AI Tools controls. Each change saves itself, so there is no Save or Cancel (GB2-F9EGVV). */
export function wireAnalysisSettingsDialog(root: HTMLElement, id: string, state: AnalysisSettingsState) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  const addBackupDialog = () => document.getElementById(`${id}-add-backup`);
  const providerOf = (target: Element) => target.closest<HTMLElement>('[data-provider]')?.dataset.provider;
  // GB2-WJ48JJ: leaving or reloading the page sends the newest unsaved change instead of dropping it.
  window.addEventListener(
    'pagehide',
    () => {
      state.flush();
    },
    { signal },
  );
  // The Add Backup Provider dialog renders while a choice is open; open it once it is in the document.
  const stopAddBackup = effect(() => {
    if (state.backupChoice.value === null) return;
    queueMicrotask(() => {
      const surface = addBackupDialog();
      if (surface instanceof HTMLDialogElement && !surface.open) openDialog(surface);
    });
  });
  function closeAddBackup() {
    const surface = addBackupDialog();
    if (surface instanceof HTMLDialogElement && surface.open) closeDialog(surface);
    state.closeBackupDialog();
  }
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const actionElement = event.target.closest<HTMLElement>('[data-action]');
      const action = actionElement?.dataset.action;
      const modal = dialog();
      if (action === `${id}:open` && modal !== null) {
        void state.refresh();
        openDialog(modal);
      }
      if (action === `${id}:add-backup`) state.openBackupDialog();
      if (action === `${id}:add-backup-cancel`) closeAddBackup();
      if (action === `${id}:add-backup-confirm`) {
        const provider = providerOf(event.target);
        closeAddBackup();
        if (provider !== undefined) state.addBackup(provider);
      }
      if (action === `${id}:remove-backup`) {
        const provider = providerOf(event.target);
        if (provider !== undefined) state.removeBackup(provider);
      }
      if (action === `${id}:backup-menu`) {
        // The row's own activation opens its trailing "…" menu, the row's only commands.
        actionElement?.closest('[data-analysis-backup]')?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.click();
      }
    },
    { signal },
  );
  root.addEventListener(
    'kui-request-close',
    (event) => {
      if (event.target instanceof Element && event.target.id === `${id}-add-backup`) state.closeBackupDialog();
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target instanceof HTMLInputElement && target.name === `${id}-backup-choice`) {
        state.chooseBackupCandidate(target.value);
        return;
      }
      if (target.closest<HTMLElement>('[data-analysis-settings]')?.dataset.analysisSettings !== id) return;
      if (target instanceof HTMLInputElement && target.name === 'analysis-topic') {
        state.chooseTopic(target.value, target.checked);
      }
      if (target.tagName !== 'KUI-SELECT' || !('value' in target) || typeof target.value !== 'string') return;
      const value = target.value || null;
      const name = target.getAttribute('name') ?? '';
      if (name === 'analysis-provider') state.chooseProvider(value);
      if (name.startsWith(modelName)) state.chooseModel(name.slice(modelName.length), value);
      if (name.startsWith(effortName)) state.chooseEffort(name.slice(effortName.length), value);
    },
    { signal },
  );
  // Backups reorder by drag and Alt+Shift+Arrow; the wiring is armed on the first drag or key, as in Hot Sheet 2.
  let armed: HTMLElement | null = null;
  let stopReorder: (() => void) | undefined;
  const arm = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    const list = event.target.closest<HTMLElement>(`[data-list-id="${CSS.escape(`${id}-backups`)}"]`);
    if (list === null || list === armed) return;
    stopReorder?.();
    armed = list;
    stopReorder = wireListReorder(list, {
      onReorder: ({ sourceIds, target }) => {
        state.placeBackups(sourceIds, target);
      },
    });
  };
  root.addEventListener('dragstart', arm, { signal, capture: true });
  root.addEventListener('keydown', arm, { signal, capture: true });
  return () => {
    controller.abort();
    stopAddBackup();
    stopReorder?.();
  };
}
