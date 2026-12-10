import { Button } from '@kerfjs/ui/button';
import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { signal } from 'kerfjs';

import {
  createContextExpansion,
  diffBlocks,
  resetContextOnChange,
} from '../../../components/diff/context-expansion.js';
import { createFindState, findMatches, findReadout, findResult } from '../../../components/diff/diff-find.js';
import { DiffFindControls, wireDiffFind } from '../../../components/diff/diff-find-controls.js';
import { wireDiffWindow } from '../../../components/diff/diff-window-wiring.js';
import { wireLineCursor } from '../../../components/diff/line-cursor.js';
import { createTextDiffState, TextDiff, wireContextExpander } from '../../../components/diff/text-diff.js';
import type { TextHunk } from '../../../components/diff/text-diff-model.js';
import { TextDiffToolbar, wireTextDiffToolbar } from '../../../components/diff/text-diff-toolbar.js';
import { wireDiscussion } from '../../../components/discussion/discussion-inspector.js';
import { createDiscussionState, type Thread } from '../../../components/discussion/discussion-state.js';
import { LineDiscussion } from '../../../components/discussion/line-discussion.js';
import { createReviewSourceState, type ReviewFiles } from '../../../components/review/review-source.js';
import {
  createReviewWorkbenchState,
  ReviewWorkbench,
  wireReviewWorkbench,
} from '../../../components/review/review-workbench.js';
import { SourceContext } from '../../../components/review/source-context.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';
import { comparisonContentExamples } from './comparison-content-examples.js';
import { fixtureHunks as hunks } from './text-fixtures.js';

const id = 'catalog-text-diff';
const workbench = createReviewWorkbenchState();
const state = createTextDiffState();
const unwrapped = createTextDiffState();
unwrapped.wrap.value = false;
const contextId = 'catalog-text-diff-context';
const findId = 'catalog-text-diff-find';
const find = createFindState();
const fileLines = 120;
const reviewFiles: ReviewFiles = {
  identity: 'Fieldnotes',
  branch: 'feature/review-bundles',
  comparison: 'Working tree',
  files: [{ path: 'src/bundle.ts', previous_path: null, status: 'modified' }],
};
// A thread on a line the diff hides: it appears with the line once the controls reveal it (HS2-DZ8ZR6).
const hiddenLineThread: Thread = {
  id: 1,
  revision: 1,
  anchor: { path: 'src/bundle.ts', side: 'after', revision: 'fixture', target: { kind: 'line', start: 50, end: 50 } },
  origin: { kind: 'reviewer', category: 'style' },
  opening: { author: 'Reviewer', markdown: 'This helper is easy to miss from the diff.', attachments: [] },
  replies: [],
};
// A second hunk far below the first leaves unchanged runs at the head, between the hunks and at the tail.
const farHunk: TextHunk = {
  before_start: 70,
  before_count: 3,
  after_start: 72,
  after_count: 3,
  lines: [
    { before_line: 70, after_line: 72, kind: 'context', text: '  return bundles;', ends_with_newline: true },
    { before_line: 71, after_line: null, kind: 'removed', text: '  cache.clear();', ends_with_newline: true },
    { before_line: null, after_line: 73, kind: 'added', text: '  cache.delete(review.id);', ends_with_newline: true },
    { before_line: 72, after_line: 74, kind: 'context', text: '}', ends_with_newline: true },
  ],
};
const discussion = createDiscussionState(
  createReviewSourceState(reviewFiles, () => Promise.resolve(reviewFiles)),
  () => Promise.resolve([hiddenLineThread]),
);
discussion.threads.value = [hiddenLineThread];
const demoHunks = [...hunks, farHunk];
// GB2-J4SPZ6: a generated 5,000-line change, long enough that the diff renders a window of rows (GB2-SS93CC).
const longLines = 5000;
const longHunks: TextHunk[] = [
  {
    before_start: 1,
    before_count: longLines,
    after_start: 1,
    after_count: longLines,
    lines: Array.from({ length: longLines * 2 }, (_, index) => {
      const line = (index % longLines) + 1;
      const removed = index < longLines;
      return {
        before_line: removed ? line : null,
        after_line: removed ? null : line,
        kind: removed ? 'removed' : 'added',
        text: `export const entry${line} = ${removed ? 'previous' : 'next'}(${line});`,
        ends_with_newline: true,
      };
    }),
  },
];
const long = signal(false);
const shown = () =>
  long.value
    ? { hunks: longHunks, lines: longLines, path: 'src/entries.ts' }
    : { hunks: demoHunks, lines: fileLines, path: 'src/bundle.ts' };
const demoResult = signal<{ kind: 'text'; revision: string; hunks: TextHunk[]; after_lines: number }>({
  kind: 'text',
  revision: 'fixture',
  hunks: demoHunks,
  after_lines: fileLines,
});
// Deterministic lines stand in for the host so the controls run for real without an API call.
const context = createContextExpansion(
  demoResult,
  () => ({ source: { kind: 'paths', before: 'before', after: 'after' }, index: 0, path: 'src/bundle.ts' }),
  (_selection, _revision, range) =>
    Promise.resolve({
      lines: Array.from({ length: range.end - range.start + 1 }, (_, offset) => ({
        text: `  const unchanged${range.start + offset} = ${range.start + offset};`,
        ends_with_newline: true,
      })),
      total: fileLines,
    }),
);

export function TextDiffDemo() {
  const fixture = shown();
  const found = findResult(
    diffBlocks(fixture.hunks, fixture.lines, context.expansion.value),
    find.query.value,
    find.current.value,
  );
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'text-diff' }}>
      <CatalogExample label="Text Review" viewport={{ width: 'full', height: 'app', frame: 'solid' }}>
        <ReviewWorkbench
          id={id}
          state={workbench}
          projectTitle="Fieldnotes"
          comparisonTitle={fixture.path.slice(fixture.path.lastIndexOf('/') + 1)}
          inspectorTitle="Inspector"
          navigator={<SourceContext identity="feature/review-bundles" comparison="Working tree" />}
          comparison={
            <TextDiff
              hunks={fixture.hunks}
              path={fixture.path}
              state={state}
              context={{ id: contextId, total: fixture.lines, expansion: context.expansion.value }}
              find={found}
              comments
              rowContent={(_before, after) => (
                <LineDiscussion
                  threads={discussion.threads.value.filter(
                    ({ anchor }) => anchor.target.kind === 'line' && anchor.target.start === after,
                  )}
                  active={discussion.threadId.value}
                />
              )}
            />
          }
          comparisonToolbar={
            <>
              <TextDiffToolbar id={id} state={state} />
              <DiffFindControls id={findId} state={find} readout={findReadout(found)} matches={found.matches.length} />
            </>
          }
          inspector={<EmptyState title="No Discussion Selected" />}
        />
        <Button action={`${id}:long`} emphasis="secondary" disabled={long.value}>
          Show Long Diff
        </Button>
        {resetDemo(id)}
      </CatalogExample>
      <CatalogExample label="Read-Only Definition" viewport={{ width: 'full' }}>
        <TextDiff
          hunks={[]}
          path="src/bundle.ts"
          state={state}
          definition={{
            path: 'src/bundle.ts',
            side: 'before',
            revision: 'fixture',
            diff_revision: null,
            line: 2,
            index: null,
            text: 'type ReviewId = string;\nexport function bundlePath(id: ReviewId) {\n  return id + ".md";\n}',
          }}
          snapshot
        />
      </CatalogExample>
      {comparisonContentExamples()}
      <CatalogExample label="Long Unwrapped Line" viewport={{ width: 'medium' }}>
        <TextDiff
          hunks={[]}
          path="src/bundle.ts"
          state={unwrapped}
          definition={{
            path: 'src/bundle.ts',
            side: 'after',
            revision: 'fixture',
            diff_revision: null,
            line: 1,
            index: null,
            text: 'export const review = resolveRepositoryCompatibilityResultsForReleaseCandidatesWithLongRunningBranches();',
          }}
          snapshot
        />
      </CatalogExample>
    </CatalogExampleStack>
  );
}

export function wireTextDiffDemo(root: HTMLElement) {
  const stopView = wireReviewWorkbench(root, id, workbench);
  const stopToolbar = wireTextDiffToolbar(root, id, state);
  const stopContext = wireContextExpander(root, contextId, (gap, direction) => void context.expand(gap, direction));
  const stopContextReset = resetContextOnChange(context, demoResult);
  const stopFind = wireDiffFind(root, findId, find, () => {
    const fixture = long.peek() ? { hunks: longHunks, lines: longLines } : { hunks: demoHunks, lines: fileLines };
    return findMatches(diffBlocks(fixture.hunks, fixture.lines, context.expansion.peek()), find.query.peek()).length;
  });
  const stopWindow = wireDiffWindow(root, state);
  const stopCursor = wireLineCursor(root, state);
  const show = (value: boolean) => {
    long.value = value;
    find.current.value = 0;
    demoResult.value = {
      kind: 'text',
      revision: 'fixture',
      hunks: value ? longHunks : demoHunks,
      after_lines: value ? longLines : fileLines,
    };
  };
  const stopLong = wireDemoAction(root, `${id}:long`, () => {
    show(true);
  });
  const stopReset = wireDemoAction(root, `${id}:reset`, () => {
    show(false);
    find.query.value = '';
    state.window.value = null;
    state.cursor.value = null;
  });
  const stopDiscussion = wireDiscussion(
    root,
    discussion,
    () => undefined,
    () => undefined,
  );
  return () => {
    stopReset();
    stopLong();
    stopCursor();
    stopWindow();
    stopFind();
    stopDiscussion();
    stopContextReset();
    stopContext();
    stopToolbar();
    stopView();
  };
}
