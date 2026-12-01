import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { DiscussionInspector, wireDiscussion } from '../../../components/discussion/discussion-inspector.js';
import { createDiscussionState, type Thread } from '../../../components/discussion/discussion-state.js';
import { createReviewSourceState } from '../../../components/review/review-source.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { longThread, reviewerThread } from './thread-fixtures.js';

const id = 'focused-inspector';
function fixture(thread: Thread) {
  const path = thread.anchor.path;
  const files = {
    identity: 'Fieldnotes',
    branch: 'main',
    comparison: 'Working tree',
    files: [{ path, previous_path: null, status: 'modified' as const }],
  };
  const source = createReviewSourceState(files, () => Promise.resolve(files));
  let current = thread;
  const state = createDiscussionState(source, (_selection, operation) => {
    if (operation?.kind === 'edit' && typeof operation.markdown === 'string')
      current = { ...current, opening: { ...current.opening, markdown: operation.markdown } };
    if (operation?.kind === 'reply' && typeof operation.markdown === 'string')
      current = {
        ...current,
        replies: [
          ...current.replies,
          {
            id: current.replies.length + 1,
            message: { author: 'Reviewer', markdown: operation.markdown, attachments: [] },
          },
        ],
      };
    return Promise.resolve([current]);
  });
  const reset = async () => {
    current = thread;
    state.resetEditor();
    await source.open({ kind: 'paths', before: 'before', after: 'after' });
    source.selected.value = 0;
    await state.refreshCurrent();
    await state.showThread(thread.id);
  };
  return { state, reset };
}
const ready = fixture(reviewerThread);
const overflow = fixture(longThread);

export function DiscussionInspectorDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'discussion-inspector' }}>
      {focusedExamples({
        populated: (
          <div id={`${id}-ready`}>
            <DiscussionInspector
              state={ready.state}
              path={reviewerThread.anchor.path}
              revision={reviewerThread.anchor.revision}
            />
          </div>
        ),
        overflow: (
          <div id={`${id}-overflow`}>
            <DiscussionInspector
              state={overflow.state}
              path={longThread.anchor.path}
              revision={longThread.anchor.revision}
            />
          </div>
        ),
        viewport: { width: 'sidebar' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireDiscussionInspectorDemo(root: HTMLElement) {
  const readyView = root.querySelector<HTMLElement>(`#${id}-ready`);
  const overflowView = root.querySelector<HTMLElement>(`#${id}-overflow`);
  const stop =
    readyView === null
      ? undefined
      : wireDiscussion(
          readyView,
          ready.state,
          () => undefined,
          () => undefined,
        );
  const stopOverflow =
    overflowView === null
      ? undefined
      : wireDiscussion(
          overflowView,
          overflow.state,
          () => undefined,
          () => undefined,
        );
  const reset = () => {
    void ready.reset();
    void overflow.reset();
  };
  reset();
  const wire = wireDemoAction(root, `${id}:reset`, reset);
  return () => {
    stop?.();
    stopOverflow?.();
    wire();
  };
}
