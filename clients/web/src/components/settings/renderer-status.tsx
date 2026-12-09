import { Button } from '@kerfjs/ui/button';
import { ContentItem } from '@kerfjs/ui/content-item';
import { Text } from '@kerfjs/ui/text';
import { TextField } from '@kerfjs/ui/text-field';

import { chosenPath, type PathSource, type Readiness, type RequirementState } from './renderer-state.js';

const problems: Record<Exclude<RequirementState, 'ok'>, string | undefined> = {
  unset: undefined,
  relative: 'Needs an absolute path.',
  missing: 'File not found.',
};

/**
 * One Settings > Plugins path (GB2-8YY3TM). A variable the host started with wins and is shown read-only;
 * otherwise the person's saved path, or the automatically found one as a placeholder. It saves on commit.
 */
export function renderPathField({
  id,
  label,
  pathKey,
  variable,
  source,
  path,
  state,
  saving,
  error,
  choosable = false,
}: {
  id: string;
  label: string;
  pathKey: string;
  variable: string;
  source: PathSource;
  path?: string | undefined;
  state: RequirementState;
  saving: boolean;
  error?: string | undefined;
  /** The host can open a native file dialog (GB2-HY9XHM). */
  choosable?: boolean;
}) {
  const hint =
    source === 'environment'
      ? `Using the path specified in ${variable}.`
      : source === 'detected'
        ? 'Found automatically.'
        : undefined;
  // KF-Y10H6X: the button follows the field, since Kerf's lint rejects it as a TextField labelAccessory.
  return (
    <>
      <TextField
        label={label}
        size="compact"
        name={`${id}:path`}
        value={chosenPath({ source, path })}
        placeholder={source === 'detected' ? path : undefined}
        readOnly={source === 'environment'}
        disabled={saving}
        hint={hint}
        error={error ?? (state === 'ok' ? undefined : problems[state])}
        spellcheck={false}
        autocapitalize="off"
        autocorrect="off"
        autocomplete="off"
        rootAttributes={{ 'data-plugin-path': pathKey }}
      />
      {choosable && source !== 'environment' ? (
        <Button
          size="compact"
          emphasis="link"
          action={`${id}:choose`}
          ariaLabel={`Choose ${label}…`}
          disabled={saving}
          rootAttributes={{ 'data-plugin-path': pathKey }}
        >
          Choose…
        </Button>
      ) : null}
    </>
  );
}

export function RendererStatus({
  id,
  renderer,
  saving = false,
  error,
  choosable = false,
}: {
  id: string;
  renderer: Readiness['renderer'];
  saving?: boolean;
  error?: string | undefined;
  choosable?: boolean;
}) {
  const field = renderPathField({
    id,
    label: 'Renderer Path',
    pathKey: renderer.key,
    variable: renderer.variable,
    source: renderer.source,
    path: renderer.path,
    state: renderer.state === 'missing' ? 'missing' : 'ok',
    saving,
    error,
    choosable,
  });
  switch (renderer.state) {
    case 'not_configured':
    case 'missing':
      return <ContentItem rootAttributes={{ 'data-renderer-path': renderer.state }}>{field}</ContentItem>;
    case 'local':
      return (
        <ContentItem rootAttributes={{ 'data-renderer-path': renderer.state }}>
          <Text weight="strong" flush>
            Local Diagram Adapter
          </Text>
          <Text tone="quiet" size="compact" flush>
            Built in. No setup needed.
          </Text>
          {field}
        </ContentItem>
      );
    case 'custom':
      return (
        <ContentItem rootAttributes={{ 'data-renderer-path': renderer.state }}>
          <Text weight="strong" flush>
            Custom Renderer
          </Text>
          <Text tone="quiet" size="compact" flush>
            Glassbox cannot tell which formats it supports; each render reports its own failure.
          </Text>
          {field}
        </ContentItem>
      );
  }
}
