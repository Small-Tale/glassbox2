import '@kerfjs/ui/document.css';
import '@kerfjs/ui/layout.css';
import './style.css';

import { EmptyState } from '@kerfjs/ui/empty-state';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { wireToolbarVisibility } from '@kerfjs/ui/wire-toolbar-visibility';
import { effect, mount, signal } from 'kerfjs';
import {
  ChevronLeft,
  ChevronRight,
  Code,
  Columns2,
  Compass,
  GitCompareArrows,
  ListTree,
  Rows2,
  Search,
  ShieldAlert,
  Workflow,
  WrapText,
} from 'lucide';

import { AnalysisContext } from '../components/analysis/analysis-context.js';
import { AnalysisControls, wireAnalysisControls } from '../components/analysis/analysis-controls.js';
import { createAnalysisState } from '../components/analysis/analysis-state.js';
import { ComparisonToolsMenu, wireComparisonToolsMenu } from '../components/diff/comparison-tools-menu.js';
import { createContextExpansion, diffBlocks, resetContextOnChange } from '../components/diff/context-expansion.js';
import {
  createFindState,
  findMatches,
  findReadout,
  findResult,
  resetFindOnChange,
} from '../components/diff/diff-find.js';
import { DiffFindControls, wireDiffFind } from '../components/diff/diff-find-controls.js';
import { createMediaDiffState, MediaDiff, mediaModeLabel, wireMediaDiff } from '../components/diff/media-diff.js';
import { MediaDiffToolbar } from '../components/diff/media-diff-toolbar.js';
import { modeForImages } from '../components/diff/media-mode.js';
import { selectedDiff } from '../components/diff/selected-diff.js';
import { createTextDiffState, effectiveLayout, TextDiff, wireContextExpander } from '../components/diff/text-diff.js';
import { TextDiffToolbar, wireTextDiffToolbar } from '../components/diff/text-diff-toolbar.js';
import { DiscussionInspector, wireDiscussion } from '../components/discussion/discussion-inspector.js';
import { createDiscussionState } from '../components/discussion/discussion-state.js';
import { LineCommentAction } from '../components/discussion/line-comment-action.js';
import { LineDiscussion } from '../components/discussion/line-discussion.js';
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
  includesDefinition,
  supportsDefinitions,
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
import { createSymbolOutline } from '../components/review/symbol-outline.js';
import { SymbolOutlineAction } from '../components/review/symbol-outline-action.js';
import { SymbolOutlineDialog, wireSymbolOutline } from '../components/review/symbol-outline-dialog.js';
import { AnalysisSettingsAction } from '../components/settings/analysis-settings-action.js';
import { AnalysisSettingsDialog, wireAnalysisSettingsDialog } from '../components/settings/analysis-settings-dialog.js';
import { createAnalysisSettingsState } from '../components/settings/analysis-settings-state.js';
import { AppearanceMenu, wireAppearanceMenu } from '../components/settings/appearance-menu.js';
import { createAppearanceState } from '../components/settings/appearance-state.js';
import { RendererAction } from '../components/settings/renderer-action.js';
import { RendererDialog, wireRendererDialog } from '../components/settings/renderer-dialog.js';
import { createRendererState } from '../components/settings/renderer-state.js';
import { StorageAction } from '../components/settings/storage-action.js';
import { StorageDialog, wireStorageDialog } from '../components/settings/storage-dialog.js';
import { createStorageState } from '../components/settings/storage-state.js';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root.');

const workbench = createReviewWorkbenchState();
const source = createReviewSourceState();
const history = createReviewHistory();
const definitions = createDefinitionLookup();
const textDiff = createTextDiffState();
const diff = selectedDiff(source);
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
const appearance = createAppearanceState();
const appearanceId = 'glassbox-appearance';
const handoff = createHandoffState();
const shareId = 'glassbox-share';
const exportId = 'glassbox-export';
const outlineId = 'glassbox-symbol-outline';
const toolsId = 'glassbox-comparison-tools';
const outline = createSymbolOutline();
const rendererId = 'glassbox-renderers';
const renderers = createRendererState();
const storageId = 'glassbox-storage';
const storage = createStorageState();
const analysisSettings = createAnalysisSettingsState();
const analysisSettingsId = 'glassbox-analysis-settings';
const delivery = createExportState();
void effect(() => {
  const preference = appearance.appearance.value;
  if (preference === 'system') delete document.documentElement.dataset.kuiScheme;
  else document.documentElement.dataset.kuiScheme = preference;
});
mount(root, () => {
  const review = source.review.value;
  const index = source.selected.value;
  const file = index === undefined ? undefined : review?.files[index];
  const result = diff.result.value;
  const definition = history.active()?.definition;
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
  const threadMap = new Map<string, typeof threads>();
  for (const thread of threads) {
    if (thread.anchor.target.kind !== 'line') continue;
    const key = `${thread.anchor.side}:${thread.anchor.target.start}`;
    const existing = threadMap.get(key);
    if (existing === undefined) threadMap.set(key, [thread]);
    else existing.push(thread);
  }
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
    />
  );
  let comparisonToolbar;
  let comparisonToolbarEnd;
  let comparisonOutline;
  if (snapshot) {
    comparison = <TextDiff hunks={[]} path={definition.path} state={textDiff} definition={definition} snapshot />;
  } else if (file !== undefined) {
    switch (result?.kind) {
      case 'text': {
        const diagram = diff.showDiagram.value ? diff.diagram.value : null;
        const diagramControl =
          result.diagram === true ? (
            <ToolbarControlGroup label="Diagram View" content="icon">
              <ToolbarButton
                action="toggle-diagram"
                disabled={diff.diagramPending.value}
                pressed={diagram !== null}
                ariaLabel={diagram === null ? 'Render Diagram' : 'Show Diagram Source'}
                title={diagram === null ? 'Render Diagram' : 'Show Diagram Source'}
                icon={
                  diagram === null ? (
                    <LucideIcon icon={Workflow} name="workflow" />
                  ) : (
                    <LucideIcon icon={Code} name="code" />
                  )
                }
              />
            </ToolbarControlGroup>
          ) : null;
        if (diagram !== null) {
          comparison = <MediaDiff id={mediaId} images={diagram} state={mediaDiff} />;
          comparisonToolbar = (
            <>
              <MediaDiffToolbar id={mediaId} images={diagram} state={mediaDiff} allowRegions={false} />
              {diagramControl}
            </>
          );
          break;
        }
        const symbolsAvailable = source.activeSource.value?.kind === 'git' && supportsDefinitions(file.path);
        comparisonOutline = <SymbolOutlineAction id={outlineId} enabled={symbolsAvailable} />;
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
              lineControl={(side, line) => <LineCommentAction side={side} line={line} />}
              rowContent={(before, after) => (
                <LineDiscussion
                  threads={[...(threadMap.get(`before:${before}`) ?? []), ...(threadMap.get(`after:${after}`) ?? [])]}
                  active={discussion.threadId.value}
                  highlightRisk={analysis.modes.risk.enabled.value}
                />
              )}
            />
          ) : (
            <EmptyState title="No Text Changes" />
          );
        comparisonToolbarEnd = (
          <DiffFindControls
            id={findId}
            state={find}
            readout={findReadout(found)}
            matches={found.matches.length}
            fieldPlacement="end"
          />
        );
        comparisonToolbar = (
          <>
            <TextDiffToolbar id={diffToolbarId} state={textDiff} />
            <ComparisonToolsMenu
              id={toolsId}
              tools={[
                { action: `${findId}:open`, label: 'Find in Diff', icon: Search, iconName: 'search' },
                {
                  action: `${diffToolbarId}:split`,
                  label: 'Side by Side',
                  icon: Columns2,
                  iconName: 'columns-2',
                  checked: effectiveLayout(textDiff) === 'split',
                },
                {
                  action: `${diffToolbarId}:inline`,
                  label: 'Inline',
                  icon: Rows2,
                  iconName: 'rows-2',
                  checked: effectiveLayout(textDiff) === 'inline',
                },
                {
                  action: `${diffToolbarId}:wrap`,
                  label: 'Wrap',
                  icon: WrapText,
                  iconName: 'wrap-text',
                  checked: textDiff.wrap.value,
                },
                {
                  action: `${outlineId}:open`,
                  label: 'Symbol Outline',
                  icon: ListTree,
                  iconName: 'list-tree',
                  disabled: !symbolsAvailable,
                },
                {
                  action: `${analysisId}:risk`,
                  label: 'Risk Analysis',
                  icon: ShieldAlert,
                  iconName: 'shield-alert',
                  checked: analysis.modes.risk.enabled.value,
                },
                {
                  action: `${analysisId}:guidance`,
                  label: 'Code Guidance',
                  icon: Compass,
                  iconName: 'compass',
                  checked: analysis.modes.guidance.enabled.value,
                },
              ]}
            />
            <AnalysisControls id={analysisId} state={analysis} />
            {diagramControl}
          </>
        );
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
        comparisonToolbar = <MediaDiffToolbar id={mediaId} images={result} state={mediaDiff} />;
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
      case undefined:
        comparison = <EmptyState title="Loading Comparison" />;
        break;
    }
  }
  const selected = snapshot ? undefined : selectedAnalysis();
  return (
    <>
      <ReviewWorkbench
        id="glassbox-workbench"
        state={workbench}
        projectTitle={review?.identity ?? 'Changed Files'}
        comparisonTitle={(definition?.path ?? file?.path)?.split(/[\\/]/u).at(-1) ?? 'Review'}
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
            state={source}
            progress={progress}
            ordering={{ order: fileOrder, analysis }}
          />
        }
        navigatorFooter={renderReviewProgressFooter(progress, review?.files.length ?? 0)}
        comparison={comparison}
        comparisonToolbar={comparisonToolbar}
        comparisonToolbarEnd={comparisonToolbarEnd}
        comparisonNavigation={
          review === null ? undefined : (
            <>
              <ToolbarControlGroup label="Review History" content="icon">
                <ToolbarButton
                  action="review-history-back"
                  disabled={!history.canMove(-1)}
                  ariaLabel="Previous File Visit"
                  title="Previous File Visit"
                  icon={<LucideIcon icon={ChevronLeft} name="chevron-left" />}
                />
                <ToolbarButton
                  action="review-history-forward"
                  disabled={!history.canMove(1)}
                  ariaLabel="Next File Visit"
                  title="Next File Visit"
                  icon={<LucideIcon icon={ChevronRight} name="chevron-right" />}
                />
              </ToolbarControlGroup>
              {comparisonOutline}
            </>
          )
        }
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
          <>
            <ShareMenu
              id={shareId}
              state={handoff}
              ready={source.activeSource.value !== null}
              exportReady
              savedReviews
            />
            <AppearanceMenu id={appearanceId} state={appearance} />
            <AnalysisSettingsAction id={analysisSettingsId} />
            <RendererAction id={rendererId} />
            <StorageAction id={storageId} />
          </>
        }
        inspector={
          snapshot ? (
            <></>
          ) : (
            <DiscussionInspector
              state={discussion}
              path={file?.path ?? discussion.staleFile.value?.path}
              revision={result?.kind === 'text' ? result.revision : undefined}
              mediaRevisions={
                result?.kind === 'media'
                  ? { before: result.before?.revision, after: result.after?.revision }
                  : undefined
              }
            />
          )
        }
      />
      <ExportDialog id={exportId} state={delivery} />
      <SymbolOutlineDialog id={outlineId} state={outline} path={file?.path ?? ''} status={file?.status ?? 'modified'} />
      <RendererDialog id={rendererId} state={renderers} />
      <StorageDialog id={storageId} state={storage} />
      <SavedReviewDialog id={savedReviewId} state={savedReviews} changedPaths={changedPaths()} />
      <AnalysisSettingsDialog id={analysisSettingsId} state={analysisSettings} />
    </>
  );
});
void wireReviewWorkbench(root, 'glassbox-workbench', workbench);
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
void wireTextDiffToolbar(root, diffToolbarId, textDiff);
void wireToolbarVisibility(root);
void wireComparisonToolsMenu(root, toolsId, {
  [`${findId}:open`]: () => {
    find.open.value = true;
  },
});
void wireDiffFind(root, findId, find, () => {
  const content = diff.result.value;
  return content?.kind === 'text'
    ? findMatches(diffBlocks(content.hunks, content.after_lines, diffContext.expansion.peek()), find.query.peek())
        .length
    : 0;
});
void wireContextExpander(root, contextId, (gap, direction) => void diffContext.expand(gap, direction));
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
void wireMediaDiff(root, mediaId, mediaDiff, (side, target) => {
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
void wireAnalysisControls(root, analysisId, analysis, selectedAnalysis);
void wireAppearanceMenu(root, appearanceId, appearance);
void wireAnalysisSettingsDialog(root, analysisSettingsId, analysisSettings);
void wireRendererDialog(root, rendererId, renderers);
void wireStorageDialog(root, storageId, storage);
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
void appearance.load();
if (reviewLink !== null) void openLinkedReview(reviewLink);
else if (rangeLink !== null) void source.openRange(rangeLink);
else if (unstagedLink !== null) void source.openUnstaged(unstagedLink);
else void source.openDifftool();
