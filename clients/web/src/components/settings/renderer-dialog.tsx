import { Button } from '@kerfjs/ui/button';
import { ContentItem } from '@kerfjs/ui/content-item';
import { px } from '@kerfjs/ui/css-values';
import { deviceClass } from '@kerfjs/ui/device-class';
import { Disclosure } from '@kerfjs/ui/disclosure';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { List } from '@kerfjs/ui/list';
import { ListHeader } from '@kerfjs/ui/list-header';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { RefreshCw } from 'lucide';

import { copyText } from './copy-text.js';
import type { Format, RendererState } from './renderer-state.js';
import { RendererStatus, renderPathField } from './renderer-status.js';

const device = deviceClass();

const states: Record<Format['state'], string> = {
  builtin: 'Built In',
  ready: 'Ready',
  needs_setup: 'Needs Setup',
  unavailable: 'Needs a Renderer',
  unchecked: 'Not Checked',
};

export function renderRendererSettingsSection(id: string, state: RendererState, explicitOnly = false) {
  const readiness = state.readiness.value;
  const loading = state.loading.value;
  const error = state.error.value;
  const saving = state.saving.value;
  const pathErrors = state.pathErrors.value;
  const headerActions = (
    <ToolbarControlGroup appearance="borderless" single>
      <ToolbarButton
        action={`${id}:refresh`}
        ariaLabel="Check Again"
        icon={<LucideIcon icon={RefreshCw} name="refresh-cw" />}
        disabled={loading}
      />
    </ToolbarControlGroup>
  );
  const content = (
    <List gap>
      {error === '' ? null : <StateBanner tone="danger" urgency="alert" title="Renderer Status Error" detail={error} />}
      {readiness === null ? (
        <EmptyState
          busy={loading}
          title={loading ? 'Checking Plugins' : 'Plugins Unavailable'}
          detail={loading ? undefined : 'Plugin readiness could not be read.'}
        />
      ) : (
        <>
          <ListHeader label="External Renderer" />
          {explicitOnly ? (
            <ContentItem>
              {renderPathField({
                id,
                label: 'Renderer Path',
                pathKey: readiness.renderer.key,
                variable: readiness.renderer.variable,
                source: readiness.renderer.source,
                path: readiness.renderer.path,
                state: readiness.renderer.state === 'missing' ? 'missing' : 'ok',
                saving: saving === readiness.renderer.key,
                error: pathErrors[readiness.renderer.key],
                choosable: readiness.choose,
              })}
            </ContentItem>
          ) : (
            <RendererStatus
              id={id}
              renderer={readiness.renderer}
              saving={saving === readiness.renderer.key}
              error={pathErrors[readiness.renderer.key]}
              choosable={readiness.choose}
            />
          )}
          {explicitOnly ? null : <ListHeader label="Diagram Formats" />}
          {readiness.formats
            .filter((format) => !explicitOnly || format.requirements.length > 0)
            .map((format) => (
              <ContentItem rootAttributes={{ 'data-renderer-format': format.id }}>
                <Text weight="strong" flush>{`${format.name} · ${format.extensions.join(', ')}`}</Text>
                {explicitOnly && format.state === 'builtin' ? null : <Text flush>{states[format.state]}</Text>}
                {format.state === 'needs_setup' || format.state === 'unavailable' ? (
                  <>
                    <Text size="compact" flush>
                      <a href={format.install} target="_blank" rel="noopener noreferrer">
                        {`Install ${format.name}`}
                      </a>
                    </Text>
                    {format.install_command === undefined ? null : (
                      <Disclosure title="Use Homebrew" size="compact" appearance="embedded">
                        <Text size="compact" font="monospace" wrap="anywhere" flush>
                          {format.install_command}
                        </Text>
                        <Button
                          action={`${id}:copy-command`}
                          ariaLabel={`Copy ${format.name} Install Command`}
                          emphasis="plain"
                          size="compact"
                          rootAttributes={{ 'data-copy-value': format.install_command }}
                        >
                          Copy Command
                        </Button>
                      </Disclosure>
                    )}
                  </>
                ) : null}
                {format.requirements.map((requirement) =>
                  renderPathField({
                    id,
                    label: requirement.label,
                    pathKey: requirement.key,
                    variable: requirement.variable,
                    source: requirement.source,
                    path: requirement.path,
                    state: requirement.state,
                    saving: saving === requirement.key,
                    error: pathErrors[requirement.key],
                    choosable: readiness.choose,
                  }),
                )}
              </ContentItem>
            ))}
          {explicitOnly ? null : (
            <Text tone="quiet" controlMargins="rl">
              Check Again notices a tool installed since Glassbox started. Glassbox only checks whether tools are
              available.
            </Text>
          )}
          {state.copied.value === '' ? null : (
            <Text role="status" tone="quiet" controlMargins="rl">
              {state.copied.value}
            </Text>
          )}
        </>
      )}
    </List>
  );
  return { content, headerActions };
}

export function RendererDialog({
  id,
  state,
  embedded = false,
  explicitOnly = false,
}: {
  id: string;
  state: RendererState;
  embedded?: boolean;
  explicitOnly?: boolean;
}) {
  const section = renderRendererSettingsSection(id, state, explicitOnly);
  return (
    <DialogSurface
      id={id}
      className="diagram-renderers"
      label={explicitOnly ? 'Legacy Diagram Renderer' : 'Plugins'}
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(580)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id }}
      headerActions={section.headerActions}
    >
      {section.content}
    </DialogSurface>
  );
}

export function wireRendererDialog(root: HTMLElement, id: string, state: RendererState) {
  const controller = new AbortController();
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === `${id}:open`) {
        const modal = dialog();
        if (modal === null) return;
        void state.refresh();
        openDialog(modal);
      }
      if (action === `${id}:refresh`) void state.refresh();
      if (action === `${id}:choose`) {
        const key = event.target.closest<HTMLElement>('[data-plugin-path]')?.dataset.pluginPath;
        if (key !== undefined) void state.choosePath(key);
      }
      if (action === `${id}:copy-command`) {
        const value = event.target.closest<HTMLElement>('[data-copy-value]')?.dataset.copyValue;
        if (value !== undefined) void copyText(value, 'Command').then((message) => (state.copied.value = message));
      }
    },
    { signal: controller.signal },
  );
  // GB2-8YY3TM: a path saves when committed (blur or Enter), never on each keystroke.
  root.addEventListener(
    'change',
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.name !== `${id}:path`) return;
      const key = input.closest<HTMLElement>('[data-plugin-path]')?.dataset.pluginPath;
      if (key !== undefined) void state.savePath(key, input.value);
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}
