import { Button } from '@kerfjs/ui/button';
import { ContentItem } from '@kerfjs/ui/content-item';
import { Text } from '@kerfjs/ui/text';
import { batch, delegate, effect } from 'kerfjs';

import { MediaDiff, wireMediaDiff } from '../diff/media-diff.js';
import { TextDiff, type TextDiffState, wireContextExpander } from '../diff/text-diff.js';
import type { ReviewFile, ReviewSourceState } from './review-source.js';
import { type CardContent, cardHunks, type CardTarget, type SelectedFilesState } from './selected-files.ts';

const statusLabels: Record<ReviewFile['status'], string> = {
  added: 'Added',
  copied: 'Copied',
  deleted: 'Deleted',
  modified: 'Modified',
  renamed: 'Renamed',
  type_changed: 'Type Changed',
  unmerged: 'Unmerged',
};

/** The id of one image card's preview, which its wiring listens for (GB2-JP199Z). */
export const cardMediaId = (id: string, index: number) => `${id}-media-${index}`;

function body(id: string, target: CardTarget, content: CardContent, text: TextDiffState, cards: SelectedFilesState) {
  const open = (message: string) => (
    <>
      <Text flush>{message}</Text>
      <Button action={`${id}:open`} rootAttributes={{ 'data-file-index': String(target.index) }}>
        Open This File
      </Button>
    </>
  );
  switch (content.kind) {
    case 'loading':
      return (
        <Text role="status" flush>
          Loading File…
        </Text>
      );
    case 'error':
      return (
        <Text tone="danger" flush>
          {content.message}
        </Text>
      );
    case 'binary':
      return <Text flush>Binary file changed.</Text>;
    case 'unavailable_lfs':
      return <Text flush>The Git LFS object is unavailable in the local cache.</Text>;
    case 'media':
      return <MediaDiff id={cardMediaId(id, target.index)} images={content} state={cards.media(target)} flush />;
    case 'text': {
      if (content.hunks.length === 0) return <Text flush>No text changes.</Text>;
      const { hunks, truncated } = cardHunks(content.hunks);
      return (
        <>
          <TextDiff hunks={hunks} path={target.file.path} state={text} />
          {truncated ? open('This change is longer than a card shows.') : null}
        </>
      );
    }
  }
}

/**
 * GB2-NXF851: every selected file's diff as a card, in the order of the Changed Files list. Later cards render as the
 * reader approaches them.
 */
export function SelectedFilesView({ id, cards, text }: { id: string; cards: SelectedFilesState; text: TextDiffState }) {
  const targets = cards.targets();
  const shown = targets.slice(0, cards.shown.value);
  // Each card keeps its own row window; layout and wrap follow the comparison's settings.
  const cardText = { layout: text.layout, wrap: text.wrap, window: cards.window };
  return (
    <div class="selected-files-view" id={id} aria-label={`${targets.length} Selected Files`} role="region">
      {shown.map((target) => {
        const { file } = target;
        const status =
          file.previous_path === null
            ? statusLabels[file.status]
            : `${statusLabels[file.status]} from ${file.previous_path}`;
        return (
          <ContentItem
            appearance="surface"
            frame="framed"
            ariaLabel={file.path}
            rootAttributes={{ 'data-selected-file': String(target.index) }}
          >
            <Text variant="h2" size="medium" weight="strong" flush wrap="truncate" truncate="middle">
              {file.path}
            </Text>
            <Text tone="quiet" size="compact" flush>
              {status}
            </Text>
            {body(id, target, cards.content(target), cardText, cards)}
          </ContentItem>
        );
      })}
      {shown.length < targets.length ? (
        <div data-selected-files-more={id}>
          <Button action={`${id}:more`}>Show More Files</Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Loads the next cards as the end of the shown ones nears the viewport, and opens one file alone from a card.
 */
export function wireSelectedFilesView(
  root: HTMLElement,
  id: string,
  source: ReviewSourceState,
  cards: SelectedFilesState,
  onOpen?: (index: number) => void,
) {
  let frame = 0;
  let observer: IntersectionObserver | undefined;
  // The pane that scrolls the cards: later cards render once the end of the list is within a screen of its viewport.
  const scroller = (element: Element) => {
    for (let current = element.parentElement; current !== null; current = current.parentElement) {
      if (/(auto|scroll)/u.test(getComputedStyle(current).overflowY)) return current;
    }
    return null;
  };
  const check = () => {
    frame = 0;
    const more = root.querySelector(`[data-selected-files-more="${CSS.escape(id)}"]`);
    // Observe afresh after each render: a new observation reports at once, even for the same element.
    observer?.disconnect();
    observer = undefined;
    if (more === null) return;
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) cards.more();
      },
      { root: scroller(more), rootMargin: '100% 0px' },
    );
    observer.observe(more);
  };
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(check);
  };
  const stopEffect = effect(() => {
    // Rendering more cards, or their content, replaces the end of the list.
    if (cards.shown.value >= 0 && cards.contents.value.size >= 0) schedule();
  });
  // Each image card's Focus buttons and zoom act on that card alone; region comments stay in the one-file view.
  const media = new Map<string, () => void>();
  const stopMedia = effect(() => {
    const live = new Set<string>();
    for (const target of cards.targets()) {
      const content = cards.content(target);
      if (content.kind !== 'media') continue;
      const mediaId = cardMediaId(id, target.index);
      live.add(mediaId);
      if (!media.has(mediaId)) media.set(mediaId, wireMediaDiff(root, mediaId, cards.media(target)));
    }
    for (const [mediaId, stop] of media)
      if (!live.has(mediaId)) {
        stop();
        media.delete(mediaId);
      }
  });
  // Cards pass no `context`, so they show no unchanged-line controls and this wiring has nothing to expand.
  const stopContext = wireContextExpander(root, `${id}-context`, () => undefined);
  const stopMore = delegate(root, 'click', `[data-action="${id}:more"]`, () => {
    cards.more();
  });
  const stopOpen = delegate<HTMLElement>(root, 'click', `[data-action="${id}:open"]`, (_event, button) => {
    const index = Number(button.closest<HTMLElement>('[data-file-index]')?.dataset.fileIndex);
    if (!Number.isInteger(index)) return;
    batch(() => {
      source.fileActionStatus.value = '';
      source.fileSelection.value = { files: [index], anchor: index, active: index };
      source.selected.value = index;
    });
    onOpen?.(index);
  });
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    stopEffect();
    stopMedia();
    for (const stop of media.values()) stop();
    observer?.disconnect();
    stopContext();
    stopMore();
    stopOpen();
  };
}
