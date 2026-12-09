import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Pane } from '@kerfjs/ui/pane';
import { Toolbar } from '@kerfjs/ui/toolbar';
import { signal } from 'kerfjs';

import { createAnalysisState } from '../../../components/analysis/analysis-state.js';
import type { FileOrder } from '../../../components/review/file-order.js';
import {
  renderReviewFileActions,
  renderReviewProgressFooter,
  ReviewNavigator,
  wireReviewNavigator,
} from '../../../components/review/review-navigator.js';
import { createReviewProgress, watchReviewProgress } from '../../../components/review/review-progress.js';
import { createReviewSourceState, type ReviewFiles } from '../../../components/review/review-source.js';
import { SourceDialog, wireSourceDialog } from '../../../components/review/source-dialog.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const sample: ReviewFiles = {
  identity: 'Fieldnotes',
  branch: 'feature/review-bundles',
  comparison: 'Working tree',
  files: [
    { path: 'src/bundle.ts', previous_path: null, status: 'modified' },
    { path: 'src/settings.ts', previous_path: null, status: 'modified' },
    { path: 'tests/bundle.test.ts', previous_path: null, status: 'added' },
    { path: 'README.md', previous_path: null, status: 'modified' },
  ],
};
const id = 'demo-review-navigator';
const state = createReviewSourceState(sample, () => Promise.resolve(sample));
// GB2-51GSNA: two files selected around the open one; modifier clicks and Shift ranges change it live.
const severalSelected = () => {
  state.selected.value = 0;
  state.fileSelection.value = { files: [0, 2], anchor: 2, active: 0 };
};
severalSelected();
const progressId = 'demo-review-progress';
const progressState = createReviewSourceState(sample, () => Promise.resolve(sample));
progressState.selected.value = 1;
// Fixture marks stand in for the host: one file reviewed, one changed since it was reviewed.
const progressFixture = {
  list: () =>
    Promise.resolve([
      { path: 'src/bundle.ts', state: 'reviewed' as const },
      { path: 'README.md', state: 'changed' as const },
    ]),
  mark: () => Promise.resolve(),
  markMany: () => Promise.resolve(),
};
const progressContent = { value: { kind: 'text', revision: 'fixture' } };
const progress = createReviewProgress(progressState, progressContent, progressFixture);
const orderId = 'demo-review-order';
const orderState = createReviewSourceState(sample, () => Promise.resolve(sample));
const orderProgress = createReviewProgress(orderState, progressContent, progressFixture);
const order = signal<FileOrder>('risk');
// Fixture analysis: three files scored, one left out, so the Risk order shows its sections.
const risk = (path: string, aggregate: number, rationale: string) => ({
  path,
  revision: 'fixture',
  analysis: { kind: 'risk' as const, rationale, aggregate },
});
const analysis = createAnalysisState(() => undefined, {
  start: () =>
    Promise.resolve({
      id: 1,
      status: 'complete' as const,
      result: {
        files: [
          risk('src/settings.ts', 0.82, 'Writes settings without a lock.'),
          risk('src/bundle.ts', 0.45, 'New temporary file handling.'),
          risk('tests/bundle.test.ts', 0.1, 'Adds coverage only.'),
        ],
        narrative: [
          { path: 'src/bundle.ts', revision: 'fixture', reason: 'Start with the writer.' },
          { path: 'src/settings.ts', revision: 'fixture', reason: 'Then the settings it reads.' },
        ],
        skipped: [],
      },
    }),
  status: () => Promise.resolve({ id: 1, status: 'unavailable' as const, message: 'Unavailable.' }),
  cancel: () => Promise.resolve({ id: 1, status: 'cancelled' as const }),
  wait: () => Promise.resolve(),
});
const unavailableId = 'demo-review-order-unavailable';
const unavailableState = createReviewSourceState(sample, () => Promise.resolve(sample));
const unavailableOrder = signal<FileOrder>('risk');
const unavailableResult = {
  id: 2,
  status: 'unavailable' as const,
  message:
    'The analysis provider did not return an order for this comparison. Review the changed files by path or retry after the provider is available.',
};
const unavailableAnalysis = createAnalysisState(() => undefined, {
  start: () => Promise.resolve(unavailableResult),
  status: () => Promise.resolve(unavailableResult),
  cancel: () => Promise.resolve({ id: 2, status: 'cancelled' as const }),
  wait: () => Promise.resolve(),
});
const emptyId = 'demo-review-empty';
const empty = { ...sample, files: [] };
const emptyState = createReviewSourceState(empty, () => Promise.resolve(empty));

export function ReviewNavigatorDemo() {
  return (
    <CatalogExampleStack label="Review Navigator" rootAttributes={{ 'data-demo': 'review-navigator' }}>
      <CatalogExample label="Git Changed Files" viewport={{ width: 'sidebar' }}>
        <Pane header={<Toolbar label="Changed Files" trailing={renderReviewFileActions(id, state)} />}>
          <ReviewNavigator id={id} sourceDialogId={`${id}-source`} state={state} />
        </Pane>
        <SourceDialog id={`${id}-source`} state={state} />
        {resetDemo(id)}
      </CatalogExample>
      <CatalogExample label="Review Progress" viewport={{ width: 'sidebar', height: 'medium' }}>
        <Pane
          fill
          header={
            <Toolbar label="Changed Files" trailing={renderReviewFileActions(progressId, progressState, progress)} />
          }
          footer={renderReviewProgressFooter(progress, progressState.review.value?.files.length ?? 0)}
        >
          <ReviewNavigator
            id={progressId}
            sourceDialogId={`${progressId}-source`}
            state={progressState}
            progress={progress}
          />
        </Pane>
        <SourceDialog id={`${progressId}-source`} state={progressState} />
      </CatalogExample>
      <CatalogExample label="Risk and Narrative Order" viewport={{ width: 'sidebar' }}>
        <Pane
          header={
            <Toolbar label="Changed Files" trailing={renderReviewFileActions(orderId, orderState, orderProgress)} />
          }
          footer={renderReviewProgressFooter(orderProgress, orderState.review.value?.files.length ?? 0)}
        >
          <ReviewNavigator
            id={orderId}
            sourceDialogId={`${orderId}-source`}
            state={orderState}
            ordering={{ order, analysis }}
            progress={orderProgress}
          />
        </Pane>
        <SourceDialog id={`${orderId}-source`} state={orderState} />
      </CatalogExample>
      <CatalogExample label="Order Unavailable" viewport={{ width: 'sidebar' }}>
        <ReviewNavigator
          id={unavailableId}
          sourceDialogId={`${unavailableId}-source`}
          state={unavailableState}
          ordering={{ order: unavailableOrder, analysis: unavailableAnalysis }}
        />
        <SourceDialog id={`${unavailableId}-source`} state={unavailableState} />
      </CatalogExample>
      <CatalogExample label="Unchanged Comparison" viewport={{ width: 'sidebar' }}>
        <ReviewNavigator id={emptyId} sourceDialogId={`${emptyId}-source`} state={emptyState} />
        <SourceDialog id={`${emptyId}-source`} state={emptyState} />
      </CatalogExample>
    </CatalogExampleStack>
  );
}

export function wireReviewNavigatorDemo(root: HTMLElement) {
  const stopFiles = wireReviewNavigator(root, id, state);
  const stopReset = wireDemoAction(root, `${id}:reset`, severalSelected);
  const stopEmpty = wireReviewNavigator(root, emptyId, emptyState, { wireKeyboard: false });
  const stopProgress = wireReviewNavigator(root, progressId, progressState, {
    wireKeyboard: false,
    onToggleReviewed: () => void progress.toggleSelected(),
  });
  // Opening the sample as a source gives the progress something to load marks for.
  void progressState.open({ kind: 'paths', before: 'before', after: 'after' }).then(() => {
    progressState.selected.value = 1;
  });
  const stopOrder = wireReviewNavigator(root, orderId, orderState, {
    wireKeyboard: false,
    onToggleReviewed: () => void orderProgress.toggleSelected(),
    onOrder: (next) => {
      order.value = next;
      if (next !== 'path' && analysis.modes[next].status.value === null) void analysis.toggle(next);
    },
  });
  void orderState.open({ kind: 'paths', before: 'before', after: 'after' }).then(() => {
    analysis.setSource({ kind: 'paths', before: 'before', after: 'after' });
    void analysis.toggle('risk');
  });
  const stopUnavailable = wireReviewNavigator(root, unavailableId, unavailableState, {
    wireKeyboard: false,
    onOrder: (next) => {
      unavailableOrder.value = next;
      if (next !== 'path' && unavailableAnalysis.modes[next].status.value === null) {
        void unavailableAnalysis.toggle(next);
      }
    },
  });
  const unavailableSource = { kind: 'paths' as const, before: 'before', after: 'after' };
  unavailableAnalysis.setSource(unavailableSource);
  void unavailableAnalysis.toggle('risk');
  const stopWatch = watchReviewProgress(progress);
  const stopOrderWatch = watchReviewProgress(orderProgress);
  const sources = [
    [id, state],
    [progressId, progressState],
    [orderId, orderState],
    [emptyId, emptyState],
    [unavailableId, unavailableState],
  ] as const;
  const stopDialogs = sources.map(([key, source]) => wireSourceDialog(root, `${key}-source`, source));
  return () => {
    stopReset();
    stopOrderWatch();
    stopWatch();
    stopOrder();
    stopProgress();
    stopFiles();
    stopEmpty();
    stopUnavailable();
    unavailableOrder.value = 'risk';
    unavailableAnalysis.setSource(null);
    for (const stop of stopDialogs) stop();
  };
}
