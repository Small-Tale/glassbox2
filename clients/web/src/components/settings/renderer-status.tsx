import { Button } from '@kerfjs/ui/button';
import { ContentItem } from '@kerfjs/ui/content-item';
import { Disclosure } from '@kerfjs/ui/disclosure';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { Text } from '@kerfjs/ui/text';

import type { Readiness } from './renderer-state.js';

function copyPath(id: string, path: string) {
  return (
    <Button action={`${id}:copy`} emphasis="plain" size="compact" rootAttributes={{ 'data-copy-value': path }}>
      Copy Path
    </Button>
  );
}

export function renderRendererSetup({
  id,
  variable,
  path,
  restart,
  embedded = false,
}: {
  id: string;
  variable: string;
  path?: string;
  restart: boolean;
  embedded?: boolean;
}) {
  const controlMargins = embedded ? undefined : 'rl';
  return (
    <Disclosure title="How to set this up" size="compact" appearance={embedded ? 'embedded' : 'plain'}>
      <Text size="compact" wrap="anywhere" flush={embedded} controlMargins={controlMargins}>
        {`Set ${variable} to the absolute path of the tool${restart ? ', then restart Glassbox' : ''}.`}
      </Text>
      {path === undefined ? null : (
        <>
          <Text size="compact" font="monospace" wrap="anywhere" flush={embedded} controlMargins={controlMargins}>
            {`Currently ${path}`}
          </Text>
          {copyPath(id, path)}
        </>
      )}
    </Disclosure>
  );
}

export function RendererStatus({
  id,
  renderer,
  builtInFormats = [],
}: {
  id: string;
  renderer: Readiness['renderer'];
  builtInFormats?: string[];
}) {
  switch (renderer.state) {
    case 'not_configured':
      return (
        <>
          <StateBanner
            tone="info"
            title="No Renderer Configured"
            detail={
              builtInFormats.length > 0
                ? `${new Intl.ListFormat(undefined, { style: 'long', type: 'conjunction' }).format(builtInFormats)} previews are built in. Other diagram formats open as source until a trusted renderer is set up.`
                : 'Diagram files open as source until a trusted renderer is set up.'
            }
          />
          {renderRendererSetup({ id, variable: renderer.variable, restart: true })}
        </>
      );
    case 'missing':
      return (
        <>
          <StateBanner
            tone="warning"
            title="Renderer Not Found"
            detail="The configured renderer is not an absolute path to a file. Diagram files open as source."
          />
          {renderRendererSetup({ id, variable: renderer.variable, path: renderer.path, restart: true })}
        </>
      );
    case 'local':
      return (
        <ContentItem>
          <Text weight="strong" flush>
            Local Diagram Adapter
          </Text>
          <Text tone="quiet" size="compact" flush>
            Built in. No setup needed.
          </Text>
          {renderer.path === undefined ? null : (
            <Disclosure title="Location" size="compact" appearance="embedded">
              <Text size="compact" font="monospace" wrap="anywhere" flush>
                {renderer.path}
              </Text>
              {copyPath(id, renderer.path)}
            </Disclosure>
          )}
        </ContentItem>
      );
    case 'custom':
      return (
        <ContentItem>
          <Text weight="strong" flush>
            Custom Renderer
          </Text>
          <Text tone="quiet" size="compact" flush>
            Glassbox cannot tell which formats it supports; each render reports its own failure.
          </Text>
          {renderer.path === undefined ? null : (
            <Disclosure title="Location" size="compact" appearance="embedded">
              <Text size="compact" font="monospace" wrap="anywhere" flush>
                {renderer.path}
              </Text>
              {copyPath(id, renderer.path)}
            </Disclosure>
          )}
        </ContentItem>
      );
  }
}
