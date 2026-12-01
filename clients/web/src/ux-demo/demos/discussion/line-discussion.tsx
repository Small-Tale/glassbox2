import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { wireContentItems } from '@kerfjs/ui/wire-content-items';
import { signal } from 'kerfjs';

import { LineDiscussion } from '../../../components/discussion/line-discussion.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { assistantThread, longThread, reviewerThread } from './thread-fixtures.js';

const id = 'focused-line-discussion';
const active = signal<number | null>(null);

export function LineDiscussionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'line-discussion' }}>
      {focusedExamples({
        populated: <LineDiscussion threads={[reviewerThread, assistantThread]} active={active.value} highlightRisk />,
        overflow: <LineDiscussion threads={[longThread]} active={active.value} />,
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireLineDiscussionDemo(root: HTMLElement) {
  const contentItems = wireContentItems(root);
  const select = (thread: number) =>
    wireDemoAction(root, `discussion-show:${thread}`, () => {
      active.value = active.value === thread ? null : thread;
    });
  const stops = [
    select(reviewerThread.id),
    select(assistantThread.id),
    select(longThread.id),
    wireDemoAction(root, `${id}:reset`, () => {
      active.value = null;
    }),
    contentItems,
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
