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
import type { Format, RendererState, Requirement, RequirementState } from './renderer-state.js';
import { RendererStatus, renderRendererSetup } from './renderer-status.js';

const device = deviceClass();

const states: Record<Format['state'], string> = {
  builtin: 'Built In',
  ready: 'Ready',
  needs_setup: 'Needs Setup',
  unavailable: 'Needs a Renderer',
  unchecked: 'Not Checked',
};

/** The plain sentence for a requirement; the variable and path are in its disclosure (GB2-SWK512). */
const plainProblems: Record<Exclude<RequirementState, 'ok'>, string> = {
  unset: 'not set up',
  relative: 'needs an absolute path',
  missing: 'file not found',
};

function need({ label, state, detected }: Requirement) {
  if (state !== 'ok') return `${label}: ${plainProblems[state]}.`;
  return detected === true ? `Found ${label} automatically.` : `${label}: found`;
}

export function renderRendererSettingsSection(id: string, state: RendererState) {
  const readiness = state.readiness.value;
  const loading = state.loading.value;
  const error = state.error.value;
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
          title={loading ? 'Checking Renderers' : 'Renderers Unavailable'}
          detail={loading ? undefined : 'Renderer readiness could not be read.'}
        />
      ) : (
        <>
          <ListHeader label="External Renderer" />
          <RendererStatus
            id={id}
            renderer={readiness.renderer}
            builtInFormats={readiness.formats.filter(({ state }) => state === 'builtin').map(({ name }) => name)}
          />
          <ListHeader label="Diagram Formats" />
          {readiness.formats.map((format) => (
            <ContentItem rootAttributes={{ 'data-renderer-format': format.id }}>
              <Text weight="strong" flush>{`${format.name} · ${format.extensions.join(', ')}`}</Text>
              <Text flush>{states[format.state]}</Text>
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
              {format.requirements.map((requirement) => (
                <>
                  <Text tone="quiet" size="compact" wrap="anywhere" flush>
                    {need(requirement)}
                  </Text>
                  {requirement.state === 'ok'
                    ? null
                    : renderRendererSetup({
                        id,
                        variable: requirement.variable,
                        path: requirement.path,
                        restart: false,
                        embedded: true,
                      })}
                </>
              ))}
            </ContentItem>
          ))}
          <Text tone="quiet" controlMargins="rl">
            Check Again notices a tool installed since Glassbox started. Glassbox only checks whether tools are
            available. A changed setting needs a restart.
          </Text>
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
}: {
  id: string;
  state: RendererState;
  embedded?: boolean;
}) {
  const section = renderRendererSettingsSection(id, state);
  return (
    <DialogSurface
      id={id}
      className="diagram-renderers"
      label="Diagram Renderers"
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
      if (action === `${id}:copy` || action === `${id}:copy-command`) {
        const value = event.target.closest<HTMLElement>('[data-copy-value]')?.dataset.copyValue;
        if (value !== undefined) {
          const what = action === `${id}:copy-command` ? 'Command' : 'Path';
          void copyText(value, what).then((message) => (state.copied.value = message));
        }
      }
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}
