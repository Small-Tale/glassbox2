import { Button } from '@kerfjs/ui/button';
import { ContentItem } from '@kerfjs/ui/content-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { Text } from '@kerfjs/ui/text';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { delegate, effect, type SafeHtml } from 'kerfjs';
import { Code, Workflow } from 'lucide';

import { AnalysisContext } from '../analysis/analysis-context.js';
import type { AnalysisState } from '../analysis/analysis-state.js';
import type { FindResult } from '../diff/diff-find.js';
import { wireDiffWindow } from '../diff/diff-window-wiring.js';
import { MediaDiff, wireMediaDiff } from '../diff/media-diff.js';
import { TextDiff, type TextDiffState, wireContextExpander } from '../diff/text-diff.js';
import type { Thread } from '../discussion/discussion-state.js';
import { LineDiscussion } from '../discussion/line-discussion.js';
import { rowThreads, threadsByLine } from '../discussion/line-threads.js';
import type { ReviewFile } from './review-source.js';
import { CARD_ROWS, type CardContent, type CardTarget, type SelectedFilesState } from './selected-files.ts';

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

/** GB2-N7C83S: each card file's threads, the open thread, and whether risk threads stand out. */
export type CardDiscussion = { threads: ReadonlyMap<string, Thread[]>; active: number | null; highlightRisk: boolean };

function body(
  id: string,
  target: CardTarget,
  content: CardContent,
  text: TextDiffState,
  cards: SelectedFilesState,
  discussion: CardDiscussion | undefined,
  find: FindResult | undefined,
) {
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
      const preview = cards.diagram(target);
      if (preview?.kind === 'ready' && preview.shown) {
        return (
          <MediaDiff id={cardMediaId(id, target.index)} images={preview.images} state={cards.media(target)} flush />
        );
      }
      if (content.hunks.length === 0) return <Text flush>No text changes.</Text>;
      // Layout and wrap follow the comparison's settings. A long card renders the rows near the viewport, as the
      // one-file diff does (GB2-2N5PPJ). Its lines take comments and show their threads (GB2-N7C83S).
      const lines = threadsByLine(discussion?.threads.get(target.file.path) ?? []);
      return (
        <TextDiff
          hunks={content.hunks}
          path={target.file.path}
          state={{ ...text, window: cards.rowWindow(target) }}
          virtualizeAt={CARD_ROWS}
          find={find}
          definition={cards.declaration.value?.path === target.file.path ? cards.declaration.value : undefined}
          comments={discussion !== undefined}
          rowContent={
            discussion === undefined
              ? undefined
              : (before, after) => (
                  <LineDiscussion
                    threads={rowThreads(lines, before, after)}
                    active={discussion.active}
                    highlightRisk={discussion.highlightRisk}
                  />
                )
          }
        />
      );
    }
  }
}

/**
 * GB2-NXF851: every selected file's diff as a card, in the order of the Changed Files list. Later cards render as the
 * reader approaches them.
 */
export function SelectedFilesView({
  id,
  cards,
  text,
  discussion,
  find,
  analysis,
  renderPreview,
}: {
  id: string;
  cards: SelectedFilesState;
  text: TextDiffState;
  /** Shows each file's threads under their lines and lets a line start a comment; absent, cards are read-only. */
  discussion?: CardDiscussion;
  /** GB2-K06SPH: each card's Find matches, keyed by path. */
  find?: ReadonlyMap<string, FindResult>;
  analysis?: AnalysisState;
  renderPreview?: (target: CardTarget) => SafeHtml;
}) {
  const targets = cards.targets();
  const limit = cards.shown.value;
  const shown = cards.visibleTargets(targets);
  const more = (
    <div data-key="selected-files-more" data-selected-files-more={id}>
      <Button action={`${id}:more`}>Show More Files</Button>
    </div>
  );
  return (
    <div class="selected-files-view" id={id} aria-label={`${targets.length} Selected Files`} role="region">
      {shown.map((target, position) => {
        const { file } = target;
        const content = cards.content(target);
        const preview = cards.diagram(target);
        const hasDiagram = content.kind === 'text' && content.diagram === true;
        const diagramShown = preview?.kind === 'ready' && preview.shown;
        const diagramLabel = diagramShown ? 'Show Diagram Source' : 'Render Diagram';
        const status =
          file.previous_path === null
            ? statusLabels[file.status]
            : `${statusLabels[file.status]} from ${file.previous_path}`;
        return (
          <>
            {position === limit && limit + 1 < targets.length ? more : null}
            <ContentItem
              appearance="surface"
              frame="framed"
              ariaLabel={file.path}
              rootAttributes={{
                'data-key': `card:${target.index}:${file.path}`,
                'data-selected-file': String(target.index),
              }}
            >
              <Row hAlign="space-between" vAlign="middle" wrap={false}>
                <Text variant="h2" size="medium" weight="strong" flush wrap="truncate" truncate="middle">
                  {file.path}
                </Text>
                {hasDiagram ? (
                  <ToolbarControlGroup label="Diagram View" content="icon">
                    <ToolbarButton
                      action={`${id}:diagram`}
                      disabled={preview?.kind === 'pending'}
                      pressed={diagramShown}
                      ariaLabel={diagramLabel}
                      title={preview?.kind === 'pending' ? 'Rendering diagram…' : diagramLabel}
                      icon={
                        diagramShown ? (
                          <LucideIcon icon={Code} name="code" />
                        ) : (
                          <LucideIcon icon={Workflow} name="workflow" />
                        )
                      }
                    />
                  </ToolbarControlGroup>
                ) : null}
              </Row>
              <Text tone="quiet" size="compact" flush>
                {status}
              </Text>
              {analysis !== undefined && content.kind === 'text' ? (
                <AnalysisContext
                  id={`${id}:guidance`}
                  state={analysis}
                  selection={{ path: file.path, revision: content.revision }}
                  cardStep={cards.guidanceStep(target)}
                />
              ) : null}
              {preview?.kind === 'pending' ? (
                <Text role="status" flush>
                  Rendering diagram…
                </Text>
              ) : null}
              {preview?.kind === 'unavailable' ? (
                <StateBanner tone="warning" title="Diagram Preview Unavailable" />
              ) : null}
              {renderPreview?.(target)}
              {body(id, target, content, text, cards, discussion, find?.get(file.path))}
            </ContentItem>
          </>
        );
      })}
      {shown.length === limit && shown.length < targets.length ? more : null}
    </div>
  );
}

/**
 * Loads the next cards as the end of the shown ones nears the viewport, wires each image card's view, and keeps a
 * long card's rendered rows on the pane's viewport.
 */
export function wireSelectedFilesView(root: HTMLElement, id: string, cards: SelectedFilesState, text: TextDiffState) {
  let frame = 0;
  let observer: IntersectionObserver | undefined;
  // The pane that scrolls the cards: later cards render once the end of the list is within a screen of its viewport.
  const scroller = (element: Element) => {
    for (let current = element.parentElement; current !== null; current = current.parentElement) {
      if (/(auto|scroll)/u.test(getComputedStyle(current).overflowY)) return current;
    }
    return null;
  };
  const hasDetachedCard = () => cards.visibleTargets().length > cards.shown.peek();
  const check = () => {
    frame = 0;
    const more = root.querySelector(`[data-selected-files-more="${CSS.escape(id)}"]`);
    // Observe afresh after each render: a new observation reports at once, even for the same element.
    observer?.disconnect();
    observer = undefined;
    if (more === null || hasDetachedCard()) return;
    observer = new IntersectionObserver(
      (entries) => {
        if (!hasDetachedCard() && entries.some(({ isIntersecting }) => isIntersecting)) cards.more();
      },
      { root: scroller(more), rootMargin: '100% 0px' },
    );
    observer.observe(more);
  };
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(check);
  };
  const stopEffect = effect(() => {
    // A distant card temporarily uses the explicit Show More Files control so inserting
    // cards above it cannot scroll the revealed declaration out of the viewport.
    if (cards.visibleTargets().length >= 0 && cards.contents.value.size >= 0) schedule();
  });
  // Each image card's Focus buttons and zoom act on that card alone; region comments stay in the one-file view.
  const media = new Map<string, () => void>();
  const stopMedia = effect(() => {
    const live = new Set<string>();
    for (const target of cards.visibleTargets()) {
      const content = cards.content(target);
      const preview = cards.diagram(target);
      if (content.kind !== 'media' && !(preview?.kind === 'ready' && preview.shown)) continue;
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
  // A card whose diff may pass the row limit keeps its own window, following the pane that scrolls the cards.
  const rows = new Map<number, { window: TextDiffState['window']; stop: () => void }>();
  const stopRows = effect(() => {
    const live = new Set<number>();
    for (const target of cards.visibleTargets()) {
      const content = cards.content(target);
      if (content.kind !== 'text') continue;
      // Split rows never outnumber lines, so a diff with fewer lines and headers stays whole.
      const size = content.hunks.reduce((total, hunk) => total + hunk.lines.length + 1, 0);
      if (size <= CARD_ROWS) continue;
      const { index } = target;
      const rowWindow = cards.rowWindow(target);
      live.add(index);
      const wired = rows.get(index);
      if (wired?.window === rowWindow) continue;
      wired?.stop();
      const select = () =>
        root.querySelector<HTMLElement>(`#${CSS.escape(id)} [data-selected-file="${index}"] .text-diff[data-virtual]`);
      const stop = wireDiffWindow(
        root,
        { ...text, window: rowWindow },
        { select, scroller: (diff) => scroller(diff.closest('[data-selected-file]') ?? diff) },
      );
      rows.set(index, { window: rowWindow, stop });
    }
    for (const [index, { stop }] of rows)
      if (!live.has(index)) {
        stop();
        rows.delete(index);
      }
  });
  // Cards pass no `context`, so they show no unchanged-line controls and this wiring has nothing to expand.
  const stopContext = wireContextExpander(root, `${id}-context`, () => undefined);
  const stopMore = delegate(root, 'click', `[data-action="${id}:more"]`, () => {
    cards.more();
  });
  const stopCardActions = delegate(root, 'click', `#${CSS.escape(id)} button[data-action]`, (event, button) => {
    const action = button.getAttribute('data-action');
    if (action !== `${id}:diagram` && action !== `${id}:guidance:next` && action !== `${id}:guidance:previous`) return;
    const index = button.closest<HTMLElement>('[data-selected-file]')?.dataset.selectedFile;
    const target = cards.targets().find((card) => String(card.index) === index);
    if (target === undefined) return;
    event.preventDefault();
    if (action === `${id}:diagram`) void cards.toggleDiagram(target);
    else cards.moveGuidanceStep(target, action === `${id}:guidance:next` ? 1 : -1);
  });
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    stopEffect();
    stopMedia();
    for (const stop of media.values()) stop();
    observer?.disconnect();
    stopContext();
    stopMore();
    stopCardActions();
    stopRows();
    for (const { stop } of rows.values()) stop();
  };
}
