import { Button } from '@kerfjs/ui/button';
import { Disclosure } from '@kerfjs/ui/disclosure';
import { ListInsetText } from '@kerfjs/ui/list-inset-text';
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

export function renderRendererSetup(id: string, variable: string, path: string | undefined, restart: boolean) {
  return (
    <Disclosure title="How to set this up" size="compact" appearance="plain">
      <Text size="compact" wrap="anywhere" controlMargins="rl">
        {`Set ${variable} to the absolute path of the tool${restart ? ', then restart Glassbox' : ''}.`}
      </Text>
      {path === undefined ? null : (
        <>
          <Text size="compact" font="monospace" wrap="anywhere" controlMargins="rl">
            {`Currently ${path}`}
          </Text>
          {copyPath(id, path)}
        </>
      )}
    </Disclosure>
  );
}

export function RendererStatus({ id, renderer }: { id: string; renderer: Readiness['renderer'] }) {
  switch (renderer.state) {
    case 'not_configured':
      return (
        <>
          <StateBanner
            tone="info"
            title="No Renderer Configured"
            detail="Diagram files open as source until a trusted renderer is set up."
          />
          {renderRendererSetup(id, renderer.variable, undefined, true)}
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
          {renderRendererSetup(id, renderer.variable, renderer.path, true)}
        </>
      );
    case 'local':
      return (
        <ListInsetText>
          <Text weight="strong" flush>
            Local Diagram Adapter
          </Text>
          <Text tone="quiet" size="compact" flush>
            Built in; no renderRendererSetup needed.
          </Text>
          {renderer.path === undefined ? null : (
            <Disclosure title="Location" size="compact" appearance="plain">
              <Text size="compact" font="monospace" wrap="anywhere" controlMargins="rl">
                {renderer.path}
              </Text>
              {copyPath(id, renderer.path)}
            </Disclosure>
          )}
        </ListInsetText>
      );
    case 'custom':
      return (
        <ListInsetText>
          <Text weight="strong" flush>
            Custom Renderer
          </Text>
          <Text tone="quiet" size="compact" flush>
            Glassbox cannot tell which formats it supports; each render reports its own failure.
          </Text>
          {renderer.path === undefined ? null : (
            <Disclosure title="Location" size="compact" appearance="plain">
              <Text size="compact" font="monospace" wrap="anywhere" controlMargins="rl">
                {renderer.path}
              </Text>
              {copyPath(id, renderer.path)}
            </Disclosure>
          )}
        </ListInsetText>
      );
  }
}
