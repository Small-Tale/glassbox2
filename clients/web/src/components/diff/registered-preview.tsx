import { Button } from '@kerfjs/ui/button';
import { Row } from '@kerfjs/ui/row';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { Text } from '@kerfjs/ui/text';
import { delegate, effect } from 'kerfjs';

import { MediaDiff, wireMediaDiff } from './media-diff.js';
import type { RegisteredPreviews } from './registered-previews.js';

export function RegisteredPreview({
  id,
  target,
  previews,
  attachment,
}: {
  id: string;
  target: string;
  previews: RegisteredPreviews;
  attachment?: string;
}) {
  const before = attachment === undefined ? previews.state(`${target}:before`) : null;
  const after = previews.state(`${target}:after`);
  if (before === null && after === null) return null;
  const sides = [
    { side: 'before', state: before, name: 'Before' },
    { side: 'after', state: after, name: 'After' },
  ] as const;
  const images = {
    before: before?.kind === 'ready' ? before.image : null,
    after: after?.kind === 'ready' ? after.image : null,
  };
  return (
    <div class="registered-preview" data-key={`${id}:${target}`}>
      <Row wrap controlInsets="trbl">
        {sides.map(({ side, state, name }) => {
          if (state === null) return null;
          const verb = state.kind === 'ready' ? 'Hide' : state.kind === 'failed' ? 'Retry' : 'Show';
          const label = attachment === undefined ? `${verb} ${name} Plugin Preview` : `${verb} Plugin Preview`;
          return (
            <Button
              action={`${id}:toggle:${target}:${side}`}
              emphasis="plain"
              tone="brand"
              size="compact"
              disabled={state.kind === 'pending'}
              ariaLabel={attachment === undefined ? label : `${label} for ${attachment}`}
            >
              {label}
            </Button>
          );
        })}
      </Row>
      {sides.some(({ state }) => state?.kind === 'pending') ? <Text role="status">Rendering preview…</Text> : null}
      {sides.some(({ state }) => state?.kind === 'failed') ? (
        <StateBanner
          tone="warning"
          title="Plugin Preview Unavailable"
          rootAttributes={{ 'data-key': 'registered-preview-unavailable' }}
        />
      ) : null}
      {images.before === null && images.after === null ? null : (
        <MediaDiff
          id={`${id}:${target}`}
          images={images}
          state={previews.viewer(target)}
          labels={attachment === undefined ? undefined : { before: 'Before', after: attachment }}
          showLabels={attachment === undefined}
          flush
        />
      )}
    </div>
  );
}

export function wireRegisteredPreview(root: HTMLElement, id: string, previews: RegisteredPreviews) {
  const actionPrefix = `${id}:toggle:`;
  const stopActions = delegate(root, 'click', `button[data-action^="${actionPrefix}"]`, (_event, button) => {
    const action = button.getAttribute('data-action');
    if (action !== null) void previews.toggle(action.slice(actionPrefix.length));
  });
  const wired = new Map<string, () => void>();
  const stopViews = effect(() => {
    const visible = previews.visible();
    for (const [target, stop] of wired) {
      if (visible.has(target)) continue;
      stop();
      wired.delete(target);
    }
    for (const target of visible) {
      if (wired.has(target)) continue;
      wired.set(target, wireMediaDiff(root, `${id}:${target}`, previews.viewer(target)));
    }
  });
  return () => {
    stopActions();
    stopViews();
    for (const stop of wired.values()) stop();
  };
}
