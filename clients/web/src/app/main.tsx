import '@kerfjs/ui/document.css';
import '@kerfjs/ui/layout.css';
import './style.css';

import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { wireToolbarVisibility } from '@kerfjs/ui/wire-toolbar-visibility';
import { effect, mount, signal } from 'kerfjs';
import { ChevronLeft, ChevronRight } from 'lucide';

import { AnalysisContext } from '../components/analysis/analysis-context.js';
import { createAnalysisState } from '../components/analysis/analysis-state.js';
import { createContextExpansion, diffBlocks, resetContextOnChange } from '../components/diff/context-expansion.js';
import { createFindState, findMatches, resetFindOnChange } from '../components/diff/diff-find.js';
import { mediaModeLabel } from '../components/diff/media-diff.js';
import { createMediaDiffState } from '../components/diff/media-diff-state.ts';
import { modeForImages } from '../components/diff/media-mode.js';
import { mediaModes } from '../components/diff/media-tools.js';
import { selectedDiff } from '../components/diff/selected-diff.js';
import { createTextDiffState } from '../components/diff/text-diff.js';
import { DiscussionInspector, wireDiscussion } from '../components/discussion/discussion-inspector.js';
import { createDiscussionState } from '../components/discussion/discussion-state.js';
import {
  createSavedReviewState,
  SavedReviewDialog,
  wireSavedReviewDialog,
} from '../components/discussion/saved-review-dialog.js';
import { ExportDialog, wireExportDialog } from '../components/handoff/export-dialog.js';
import { createExportState } from '../components/handoff/export-state.js';
import { createHandoffState } from '../components/handoff/handoff-state.js';
import { ShareMenu, wireShareMenu } from '../components/handoff/share-menu.js';
import { ShareStatus } from '../components/handoff/share-status.js';
import {
  createDefinitionLookup,
  type Definition,
  wireDefinitionNavigation,
} from '../components/review/definition-navigation.js';
import type { FileOrder } from '../components/review/file-order.js';
import { createReviewHistory, wireReviewHistory } from '../components/review/review-history.js';
import {
  type CommitTarget,
  parseRangeLink,
  parseReviewLink,
  parseUnstagedLink,
  reviewLinkUrl,
} from '../components/review/review-link.js';
import {
  renderReviewFileActions,
  renderReviewProgressFooter,
  ReviewNavigator,
  wireReviewNavigator,
} from '../components/review/review-navigator.js';
import { createReviewProgress, watchReviewProgress } from '../components/review/review-progress.js';
import { createReviewSourceState } from '../components/review/review-source.js';
import {
  createReviewWorkbenchState,
  ReviewWorkbench,
  wireReviewWorkbench,
} from '../components/review/review-workbench.js';
import { createSelectedFiles } from '../components/review/selected-files.js';
import { SourceDialog, wireSourceDialog } from '../components/review/source-dialog.js';
import { createSymbolOutline } from '../components/review/symbol-outline.js';
import { SymbolOutlineDialog, wireSymbolOutline } from '../components/review/symbol-outline-dialog.js';
import { createComparisonToolbar } from './comparison-toolbar.js';
import { createComparisonView } from './comparison-view.js';
import { createSettingsRuntime } from './settings.js';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root.');

const workbench = createReviewWorkbenchState();
const source = createReviewSourceState();
const sourceDialogId = 'glassbox-comparison-source';
const history = createReviewHistory();
const definitions = createDefinitionLookup();
const textDiff = createTextDiffState();
const diff = selectedDiff(source);
const cards = createSelectedFiles(source);
const fileOrder = signal<FileOrder>('path');
const progress = createReviewProgress(source, diff.result);
void watchReviewProgress(progress);
const diffContext = createContextExpansion(diff.result, () => {
  const active = source.activeSource.value;
  const index = source.selected.value;
  const file = index === undefined ? undefined : source.review.value?.files[index];
  return active === null || index === undefined || file === undefined
    ? null
    : { source: active, index, path: file.path };
});
void effect(() => {
  if (source.activeSource.value === null || source.selected.value === undefined || diff.result.value?.kind !== 'text') {
    definitions.clear();
  }
});
void resetContextOnChange(diffContext, diff.result);
const find = createFindState();
void resetFindOnChange(find, diff.result);
const mediaDiff = createMediaDiffState();
const mediaId = 'glassbox-media-diff';
void effect(() => {
  const result = diff.result.value;
  if (result?.kind === 'media') {
    // HS2-Q3X4BX: keep the chosen mode and orientation across files when this pair supports it.
    const { mode, fellBack } = modeForImages(mediaDiff.preferred.peek(), result);
    mediaDiff.fallback.value = fellBack ? mediaModeLabel(mediaDiff.preferred.peek()) : null;
    mediaDiff.mode.value = mode;
  }
  if (result?.kind === 'loading') {
    mediaDiff.zoom.value = 100;
    mediaDiff.slice.value = 50;
    mediaDiff.drawing.value = false;
    mediaDiff.keyboardRegion.value = null;
  }
});
const discussion = createDiscussionState(source);
const savedReviews = createSavedReviewState();
const savedReviewId = 'glassbox-saved-reviews';
const changedPaths = () => new Set(source.review.value?.files.map(({ path }) => path));
const analysis = createAnalysisState(() => {
  void discussion.refreshCurrent();
});
const analysisId = 'glassbox-analysis';
void effect(() => {
  analysis.setSource(source.activeSource.value);
});

function selectedAnalysis() {
  const index = source.selected.value;
  const file = index === undefined ? undefined : source.review.value?.files[index];
  const content = diff.result.value;
  if (file === undefined || content?.kind !== 'text') return undefined;
  return { path: file.path, revision: content.revision };
}
const diffToolbarId = 'glassbox-text-diff';
const contextId = 'glassbox-diff-context';
const findId = 'glassbox-diff-find';
const settings = createSettingsRuntime(
  root,
  new Set([`${diffToolbarId}:split`, `${diffToolbarId}:inline`, ...mediaModes.map(({ key }) => `${mediaId}:${key}`)]),
  workbench.inspector,
);
const handoff = createHandoffState();
const shareId = 'glassbox-share';
const exportId = 'glassbox-export';
const outlineId = 'glassbox-symbol-outline';
const toolsId = 'glassbox-comparison-tools';
const comparisonToolbar = createComparisonToolbar({
  text: { id: diffToolbarId, state: textDiff },
  media: { id: mediaId, state: mediaDiff },
  find: { id: findId, state: find },
  analysis: { id: analysisId, state: analysis },
  outlineId,
  toolsId,
  settings: settings.button,
});
const comparisonView = createComparisonView({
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
  cardsId: 'glassbox-selected-files',
});
const outline = createSymbolOutline();
const delivery = createExportState();
mount(root, () => {
  const review = source.review.value;
  const index = source.selected.value;
  const file = index === undefined ? undefined : review?.files[index];
  const result = diff.result.value;
  const definition = history.active()?.definition;
  const { comparison, toolbarContent, snapshot, files } = comparisonView.render(file, index, definition);
  const inSettings = settings.active.value;
  const toolbar = comparisonToolbar.render(
    toolbarContent,
    result?.kind === 'loading',
    diff.diagramPending.value,
    inSettings,
  );
  const selected = snapshot || files > 1 ? undefined : selectedAnalysis();
  const navigation =
    review === null ? undefined : (
      <>
        <ToolbarControlGroup label="Review History" content="icon">
          <ToolbarButton
            action="review-history-back"
            disabled={inSettings || !history.canMove(-1)}
            ariaLabel="Previous File Visit"
            title={inSettings ? 'Available in the comparison' : 'Previous File Visit'}
            icon={<LucideIcon icon={ChevronLeft} name="chevron-left" />}
          />
          <ToolbarButton
            action="review-history-forward"
            disabled={inSettings || !history.canMove(1)}
            ariaLabel="Next File Visit"
            title={inSettings ? 'Available in the comparison' : 'Next File Visit'}
            icon={<LucideIcon icon={ChevronRight} name="chevron-right" />}
          />
        </ToolbarControlGroup>
        {toolbar.outline}
      </>
    );
  return (
    <>
      <ReviewWorkbench
        id="glassbox-workbench"
        hidden={inSettings}
        state={workbench}
        projectTitle={review?.identity ?? 'Changed Files'}
        comparisonTitle={
          files > 1 ? `${files} Files` : ((definition?.path ?? file?.path)?.split(/[\\/]/u).at(-1) ?? 'Review')
        }
        comparisonAppearance={files > 1 ? 'sunken' : 'default'}
        inspectorTitle={
          discussion.adding.value !== null
            ? 'New Comment'
            : discussion.activeThread()?.origin.kind === 'ai'
              ? 'AI Review Note'
              : discussion.activeThread()
                ? discussion.activeThread()?.anchor.target.kind === 'image_region'
                  ? 'Region Comment'
                  : 'Line Comment'
                : 'Inspector'
        }
        navigator={
          <ReviewNavigator
            id="glassbox-review-navigator"
            sourceDialogId={sourceDialogId}
            state={source}
            progress={progress}
            ordering={{ order: fileOrder, analysis }}
          />
        }
        navigatorToolbar={renderReviewFileActions('glassbox-review-navigator', source, progress)}
        navigatorFooter={renderReviewProgressFooter(progress, review?.files.length ?? 0)}
        comparison={comparison}
        comparisonToolbar={inSettings ? undefined : (toolbar.controls ?? settings.group)}
        comparisonToolbarEnd={inSettings ? undefined : toolbar.end}
        comparisonNavigation={inSettings ? undefined : navigation}
        comparisonHeader={
          selected === undefined ? undefined : <AnalysisContext id={analysisId} state={analysis} selection={selected} />
        }
        footerStatus={
          definitions.status.value !== '' ? (
            <span role="status">{definitions.status.value}</span>
          ) : handoff.status.value === '' ? undefined : (
            <ShareStatus state={handoff} />
          )
        }
        footerSettings={
          <ShareMenu id={shareId} state={handoff} ready={source.activeSource.value !== null} exportReady savedReviews />
        }
        inspector={
          snapshot ? (
            <></>
          ) : (
            <DiscussionInspector
              state={discussion}
              // GB2-NXF851: with several files shown, no one file is the comment target.
              path={files > 1 ? undefined : (file?.path ?? discussion.staleFile.value?.path)}
              revision={files <= 1 && result?.kind === 'text' ? result.revision : undefined}
              mediaRevisions={
                files <= 1 && result?.kind === 'media'
                  ? { before: result.before?.revision, after: result.after?.revision }
                  : undefined
              }
            />
          )
        }
      />
      {settings.render({ leading: navigation, trailing: toolbar.controls, end: toolbar.end })}
      <SourceDialog id={sourceDialogId} state={source} />
      <ExportDialog id={exportId} state={delivery} />
      <SymbolOutlineDialog id={outlineId} state={outline} path={file?.path ?? ''} status={file?.status ?? 'modified'} />
      <SavedReviewDialog id={savedReviewId} state={savedReviews} changedPaths={changedPaths()} />
    </>
  );
});
void wireReviewWorkbench(
  root,
  'glassbox-workbench',
  workbench,
  (target) => target instanceof HTMLDialogElement && target.id === sourceDialogId,
);
void wireSourceDialog(root, sourceDialogId, source, () => !settings.active.value);
void wireReviewNavigator(root, 'glassbox-review-navigator', source, {
  // A navigator that covers the work area closes once a file is chosen so its diff is visible (HS2-Q46BRQ).
  onFileSelect: () => {
    if (workbench.files.overlay.value) workbench.files.collapsed.value = true;
  },
  onToggleReviewed: () => void progress.toggleSelected(),
  onOrder: (order) => {
    fileOrder.value = order;
    // Choosing an analysis order runs that analysis when it has not run for this comparison.
    if (order !== 'path' && !analysis.modes[order].enabled.value && analysis.modes[order].status.value === null) {
      void analysis.toggle(order);
    }
  },
});
const historyNavigation = wireReviewHistory(
  root,
  source,
  history,
  () => {
    const content = diff.result.value;
    return content !== null && content.kind !== 'loading';
  },
  discussion.saveEdit,
  () => !settings.active.peek(),
);
void wireDefinitionNavigation(
  root,
  definitions,
  () => {
    const active = source.activeSource.value;
    const index = source.selected.value;
    const content = diff.result.value;
    const file = index === undefined ? undefined : source.review.value?.files[index];
    if (active?.kind !== 'git' || index === undefined || file === undefined || content?.kind !== 'text')
      return undefined;
    return { source: active, index, path: file.path, revision: content.revision };
  },
  historyNavigation.reveal,
);
void wireSymbolOutline(
  root,
  outlineId,
  outline,
  () => {
    const active = source.activeSource.value;
    const index = source.selected.value;
    const content = diff.result.value;
    const file = index === undefined ? undefined : source.review.value?.files[index];
    if (active?.kind !== 'git' || index === undefined || file === undefined || content?.kind !== 'text')
      return undefined;
    return { source: active, index, path: file.path, revision: content.revision, status: file.status };
  },
  historyNavigation.reveal,
);
void wireToolbarVisibility(root);
void comparisonToolbar.wire(
  root,
  () => {
    const content = diff.result.value;
    return content?.kind === 'text'
      ? findMatches(diffBlocks(content.hunks, content.after_lines, diffContext.expansion.peek()), find.query.peek())
          .length
      : 0;
  },
  () => !settings.active.peek() && diff.result.peek()?.kind === 'text' && !diff.showDiagram.peek(),
  selectedAnalysis,
);
root.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('button[data-action="toggle-diagram"]') !== null) {
    event.stopImmediatePropagation();
    void diff.toggleDiagram();
  }
});
function startRegionDraft(seed: NonNullable<ReturnType<typeof discussion.regionSeed>>) {
  mediaDiff.drawing.value = true;
  mediaDiff.keyboardRegion.value = seed;
}
void comparisonView.wire(root, (side, target) => {
  const index = source.selected.value;
  const file = index === undefined ? undefined : source.review.value?.files[index];
  const content = diff.result.value;
  if (file === undefined || content?.kind !== 'media') return;
  const revision = content[side]?.revision;
  if (revision === undefined) return;
  if (discussion.regionEdit.value !== null) {
    // Redrawing a saved region: save it through the host's validated move, and draw again if it is refused.
    void discussion.saveRegion({ path: file.path, side, revision, target }).then((saved) => {
      const seed = discussion.regionSeed();
      if (!saved && seed !== null && discussion.regionEdit.value !== null) startRegionDraft(seed);
    });
    return;
  }
  void discussion.showAdd({ path: file.path, side, revision, target });
  workbench.inspector.collapsed.value = false;
});
const exportDialog = wireExportDialog(root, exportId, delivery);
const savedReviewDialog = wireSavedReviewDialog(
  root,
  savedReviewId,
  savedReviews,
  () => source.activeSource.value,
  changedPaths,
  () => void discussion.refreshCurrent(),
  async (active, path) => {
    if (!(await discussion.saveEdit()) || source.activeSource.value !== active) return false;
    source.selected.value = undefined;
    discussion.staleFile.value = { source: active, path };
    workbench.inspector.collapsed.value = false;
    return true;
  },
);
void wireShareMenu(
  root,
  shareId,
  handoff,
  () => source.activeSource.value,
  discussion.saveEdit,
  () => {
    const active = source.activeSource.value;
    if (active !== null) exportDialog.open(active, discussion.saveEdit);
  },
  savedReviewDialog.open,
);
void wireDiscussion(
  root,
  discussion,
  (side, line) => {
    const index = source.selected.value;
    const file = index === undefined ? undefined : source.review.value?.files[index];
    const content = diff.result.value;
    if (file === undefined || content?.kind !== 'text') return undefined;
    return { side, path: file.path, revision: content.revision, target: { kind: 'line', start: line, end: line } };
  },
  () => {
    workbench.inspector.collapsed.value = false;
  },
  historyNavigation.reveal,
  {
    wholeImage: (side) => {
      const index = source.selected.value;
      const file = index === undefined ? undefined : source.review.value?.files[index];
      const content = diff.result.value;
      const revision = content?.kind === 'media' ? content[side]?.revision : undefined;
      if (file === undefined || revision === undefined) return undefined;
      return {
        path: file.path,
        side,
        revision,
        target: { kind: 'image_region', left: 0, top: 0, width: 1, height: 1 },
      };
    },
    edit: startRegionDraft,
    cancel: () => {
      mediaDiff.drawing.value = false;
      mediaDiff.keyboardRegion.value = null;
    },
  },
  // HS2-B5K6GM: a cited commit opens in a new tab, so this review keeps its state; false when the browser refuses.
  (target) => {
    // `noopener` would make window.open answer null even when the tab opened, hiding a refused tab from us.
    const tab = window.open(reviewLinkUrl(window.location.origin, target), '_blank');
    if (tab === null) return false;
    tab.opener = null;
    return true;
  },
);

// HS2-B5K6GM: a page opened for a cited commit starts on that commit's review at the cited line.
async function openLinkedReview(target: CommitTarget) {
  await source.open({ kind: 'git', directory: target.directory, mode: { kind: 'commit', revision: target.commit } });
  if (source.review.value === null) return;
  try {
    const response = await fetch('/api/v1/review/commit-location', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(target),
    });
    if (!response.ok) {
      // The commit's review is open with no file chosen, so its empty state says why the line is not shown.
      source.fileActionStatus.value = await response.text();
      return;
    }
    const destination = (await response.json()) as Definition;
    // A changed file opens with its diff; any other cited file still needs a file selected to show its excerpt.
    if (source.selected.value === undefined && source.review.value.files.length > 0) source.selected.value = 0;
    await historyNavigation.reveal(destination);
  } catch {
    source.fileActionStatus.value = 'Could not open the cited location.';
  }
}
const reviewLink = parseReviewLink(window.location.search);
const rangeLink = parseRangeLink(window.location.search);
const unstagedLink = parseUnstagedLink(window.location.search);
if (reviewLink !== null) void openLinkedReview(reviewLink);
else if (rangeLink !== null) void source.openRange(rangeLink);
else if (unstagedLink !== null) void source.openUnstaged(unstagedLink);
else
  void source.openDifftool().then(() => {
    if (source.review.peek() === null && !source.pending.peek() && !settings.active.peek()) {
      source.formOpen.value = true;
    }
  });
