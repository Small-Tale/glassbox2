import { Button } from '@kerfjs/ui/button';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { effect } from 'kerfjs';
import { GitCompareArrows } from 'lucide';

import type { AnalysisState } from '../components/analysis/analysis-state.js';
import { type createContextExpansion, diffBlocks } from '../components/diff/context-expansion.js';
import {
  countReadout,
  findAcross,
  findMatches,
  findReadout,
  findResult,
  type FindState,
} from '../components/diff/diff-find.js';
import { wireDiffWindow } from '../components/diff/diff-window-wiring.js';
import { wireLineCursor } from '../components/diff/line-cursor.js';
import { MediaDiff, wireMediaDiff } from '../components/diff/media-diff.js';
import type { MediaDiffState } from '../components/diff/media-diff-state.ts';
import { RegisteredPreview, wireRegisteredPreview } from '../components/diff/registered-preview.js';
import { createRegisteredPreviews } from '../components/diff/registered-previews.js';
import type { selectedDiff } from '../components/diff/selected-diff.js';
import { TextDiff, type TextDiffState, wireContextExpander } from '../components/diff/text-diff.js';
import type { createDiscussionState } from '../components/discussion/discussion-state.js';
import { LineDiscussion } from '../components/discussion/line-discussion.js';
import { rowThreads, threadsByLine } from '../components/discussion/line-threads.js';
import {
  type Definition,
  includesDefinition,
  supportsDefinitions,
} from '../components/review/definition-navigation.js';
import type { ReviewFile, ReviewSourceState } from '../components/review/review-source.js';
import type { SelectedFilesState } from '../components/review/selected-files.js';
import { SelectedFilesView, wireSelectedFilesView } from '../components/review/selected-files-view.js';
import type { RendererPreviewTarget } from '../shared/contract/renderer-preview.js';
import { cardOutline } from './card-outline.ts';
import type { ComparisonToolbarContent } from './comparison-toolbar.js';

type ComparisonViewOptions = {
  source: ReviewSourceState;
  sourceDialogId: string;
  diff: ReturnType<typeof selectedDiff>;
  textDiff: TextDiffState;
  mediaDiff: MediaDiffState;
  mediaId: string;
  diffContext: ReturnType<typeof createContextExpansion>;
  contextId: string;
  find: FindState;
  discussion: ReturnType<typeof createDiscussionState>;
  analysis: AnalysisState;
  cards: SelectedFilesState;
  cardsId: string;
};

export function createComparisonView({
  source,
  sourceDialogId,
  diff,
  textDiff,
  mediaDiff,
  mediaId,
  diffContext,
  contextId,
  find,
  discussion,
  analysis,
  cards,
  cardsId,
}: ComparisonViewOptions) {
  const previews = createRegisteredPreviews();
  const previewId = 'glassbox-comparison-plugin-preview';
  function render(file: ReviewFile | undefined, index: number | undefined, definition: Definition | undefined) {
    // GB2-NXF851: several selected files show as cards in a sunken comparison.
    const files = cards.targets().length;
    if (files > 1) {
      // GB2-K06SPH: one Find runs through every shown card in list order.
      const found = findAcross(cards.textCards(), find.query.value, find.current.value);
      return {
        comparison: (
          <SelectedFilesView
            id={cardsId}
            cards={cards}
            text={textDiff}
            analysis={analysis}
            renderPreview={({ index }) => (
              <RegisteredPreview id={previewId} target={String(index)} previews={previews} />
            )}
            find={found.cards}
            discussion={{
              threads: discussion.fileThreads.value,
              active: discussion.threadId.value,
              highlightRisk: analysis.modes.risk.enabled.value,
            }}
          />
        ),
        toolbarContent: {
          kind: 'files',
          readout: countReadout(found.query, found.total, found.current),
          matches: found.total,
          // GB2-5WBQE7: the outline covers the selected files even before their cards have loaded.
          symbolsAvailable:
            source.activeSource.value?.kind === 'git' &&
            cards
              .targets()
              .some(
                ({ file }) =>
                  supportsDefinitions(file.path) ||
                  (file.previous_path !== null && supportsDefinitions(file.previous_path)),
              ),
        } as ComparisonToolbarContent,
        snapshot: false,
        files,
      };
    }
    const result = diff.result.value;
    const review = source.review.value;
    const snapshot =
      definition !== undefined &&
      (definition.index === null ||
        definition.index !== index ||
        result?.kind !== 'text' ||
        result.revision !== definition.diff_revision ||
        !includesDefinition(result.hunks, definition));
    const threads =
      result?.kind === 'text'
        ? discussion.threads.value.filter(
            ({ anchor }) => anchor.path === file?.path && anchor.revision === result.revision,
          )
        : [];
    const threadMap = threadsByLine(threads);
    let comparison = (
      <EmptyState
        title={review === null ? 'No Review Open' : 'No File Selected'}
        // GB2-WYTJSX: an empty comparison says how to start; a notice from a followed link keeps priority.
        detail={
          review === null
            ? 'Open a Git repository or compare two files to start.'
            : source.fileActionStatus.value === ''
              ? 'Choose a changed file in the list.'
              : source.fileActionStatus.value
        }
        icon={<LucideIcon icon={GitCompareArrows} name="git-compare-arrows" />}
        action={
          review === null ? (
            <Button tone="brand" action={`${sourceDialogId}:open`} ariaHasPopup="dialog">
              Choose Comparison
            </Button>
          ) : null
        }
      />
    );
    let toolbarContent: ComparisonToolbarContent | undefined;
    if (snapshot) {
      comparison = <TextDiff hunks={[]} path={definition.path} state={textDiff} definition={definition} snapshot />;
    } else if (file !== undefined) {
      switch (result?.kind) {
        case 'text': {
          const diagram = diff.showDiagram.value ? diff.diagram.value : null;
          if (diagram !== null) {
            comparison = <MediaDiff id={mediaId} images={diagram} state={mediaDiff} />;
            toolbarContent = { kind: 'media', images: diagram, diagram: true };
            break;
          }
          const symbolsAvailable = source.activeSource.value?.kind === 'git' && supportsDefinitions(file.path);
          const shown = diffBlocks(result.hunks, result.after_lines, diffContext.expansion.value);
          const found = findResult(shown, find.query.value, find.current.value);
          comparison =
            result.hunks.length > 0 ? (
              <TextDiff
                hunks={result.hunks}
                path={file.path}
                state={textDiff}
                context={{ id: contextId, total: result.after_lines, expansion: diffContext.expansion.value }}
                find={found}
                definition={definition}
                symbols={symbolsAvailable}
                comments
                rowContent={(before, after) => (
                  <LineDiscussion
                    threads={rowThreads(threadMap, before, after)}
                    active={discussion.threadId.value}
                    highlightRisk={analysis.modes.risk.enabled.value}
                  />
                )}
              />
            ) : (
              <EmptyState title="No Text Changes" />
            );
          toolbarContent = {
            kind: 'text',
            diagramAvailable: result.diagram === true,
            symbolsAvailable,
            readout: findReadout(found),
            matches: found.matches.length,
          };
          if (diff.diagramPending.value || diff.diagramError.value !== '') {
            comparison = (
              <>
                <p role="status">{diff.diagramPending.value ? 'Rendering diagram…' : diff.diagramError.value}</p>
                {comparison}
              </>
            );
          }
          break;
        }
        case 'media': {
          const regions = discussion.threads.value.flatMap(({ anchor, id }) =>
            anchor.target.kind === 'image_region' &&
            anchor.path === file.path &&
            anchor.revision === result[anchor.side]?.revision
              ? [{ side: anchor.side, target: anchor.target, id }]
              : [],
          );
          comparison = <MediaDiff id={mediaId} images={result} state={mediaDiff} regions={regions} />;
          toolbarContent = { kind: 'media', images: result, diagram: false };
          break;
        }
        case 'unavailable_lfs':
          comparison = (
            <EmptyState
              title="Git LFS Media Unavailable"
              detail="The original object is unavailable in the local cache."
            />
          );
          break;
        case 'binary':
          comparison = <EmptyState title="Binary File Changed" />;
          break;
        case 'error':
          comparison = <EmptyState title="Could Not Open File" detail={result.message} />;
          break;
        case 'loading':
        case undefined: {
          comparison = <EmptyState title="Loading Comparison" />;
          const pending = diff.pendingToolbar.value;
          if (pending?.kind === 'text') {
            toolbarContent = { ...pending, symbolsAvailable: false, readout: '', matches: 0 };
          } else if (pending !== null) {
            toolbarContent = pending;
          }
          break;
        }
      }
    }
    if (!snapshot && file !== undefined && index !== undefined) {
      comparison = (
        <>
          <RegisteredPreview id={previewId} target={String(index)} previews={previews} />
          {comparison}
        </>
      );
    }
    return { comparison, toolbarContent, snapshot, files: 0 };
  }

  function wire(root: HTMLElement, onRegion: Parameters<typeof wireMediaDiff>[3]) {
    const context = wireContextExpander(root, contextId, (gap, direction) => void diffContext.expand(gap, direction));
    const media = wireMediaDiff(root, mediaId, mediaDiff, onRegion);
    // The one-file diff; a multi-file card keeps its own window (GB2-2N5PPJ).
    const diffWindow = wireDiffWindow(root, textDiff, {
      select: () => root.querySelector<HTMLElement>('.text-diff[data-virtual]:not([data-selected-file] .text-diff)'),
    });
    const selectedFiles = wireSelectedFilesView(root, cardsId, cards, textDiff);
    const lineCursor = wireLineCursor(root, textDiff);
    const stopCards = cards.watch();
    const stopPreviewControls = wireRegisteredPreview(root, previewId, previews);
    const stopPreviews = effect(() => {
      const review = source.review.value;
      const active = source.activeSource.value;
      const targets = new Map<string, RendererPreviewTarget>();
      if (review !== null && active !== null) {
        const cardTargets = cards.targets();
        const index = source.selected.value;
        const file = index === undefined ? undefined : review.files[index];
        const visible =
          cardTargets.length > 0
            ? cards.visibleTargets(cardTargets)
            : index !== undefined && file !== undefined
              ? [{ index, file }]
              : [];
        for (const target of visible) {
          const content = cardTargets.length > 0 ? cards.content(target) : diff.result.value;
          if (content === null || content.kind === 'error' || content.kind === 'loading') continue;
          for (const side of content.plugin_preview ?? []) {
            targets.set(`${target.index}:${side}`, {
              kind: 'comparison',
              file: { source: active, path: target.file.path, index: target.index },
              side,
            });
          }
        }
      }
      previews.sync(review, targets);
    });
    // GB2-N7C83S: every card shows its file's threads, and a targeted file that leaves the cards is let go.
    const stopThreads = effect(() => {
      const paths = cards.targets().map(({ file }) => file.path);
      const targeted = discussion.target.value;
      if (targeted !== null && !paths.includes(targeted)) discussion.target.value = null;
      void discussion.loadFiles(paths);
    });
    return () => {
      stopThreads();
      stopPreviews();
      stopPreviewControls();
      previews.clear();
      lineCursor();
      stopCards();
      selectedFiles();
      diffWindow();
      media();
      context();
    };
  }

  /** The one file Symbol Outline reads, while a single text file shows. */
  function outlineFile() {
    const active = source.activeSource.value;
    const index = source.selected.value;
    const content = diff.result.value;
    const file = index === undefined ? undefined : source.review.value?.files[index];
    if (active?.kind !== 'git' || index === undefined || file === undefined || content?.kind !== 'text')
      return undefined;
    return { source: active, index, path: file.path, revision: content.revision, status: file.status };
  }

  /** GB2-T8EFA6: Symbol Outline grouped by file while several files show as cards. */
  function outlineCards(root: HTMLElement, reveal: (destination: Definition) => Promise<void>) {
    return cardOutline({ root, cardsId, source, cards, textDiff, reveal });
  }

  /** The matches Find steps through: across every shown card, or in the one file's shown lines (GB2-K06SPH). */
  function findCount() {
    if (cards.targets().length > 1) return findAcross(cards.textCards(), find.query.peek(), 0).total;
    const content = diff.result.value;
    return content?.kind === 'text'
      ? findMatches(diffBlocks(content.hunks, content.after_lines, diffContext.expansion.peek()), find.query.peek())
          .length
      : 0;
  }

  /** Whether Find applies: to cards, or to one text file not shown as a diagram. */
  function findable() {
    return cards.targets().length > 1 || (diff.result.peek()?.kind === 'text' && !diff.showDiagram.peek());
  }

  return { render, wire, outlineFile, outlineCards, findCount, findable };
}
