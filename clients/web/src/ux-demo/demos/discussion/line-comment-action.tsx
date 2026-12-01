import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { signal } from 'kerfjs';

import { LineCommentAction } from '../../../components/discussion/line-comment-action.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-line-comment';
const chosen = signal('');

export function LineCommentActionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'line-comment-action' }}>
      <CatalogExample label="Populated" align="inline-control">
        <LineCommentAction side="before" line={12} />
        <LineCommentAction side="after" line={14} />
        <Text role="status">{chosen.value}</Text>
      </CatalogExample>
      <CatalogExample label="Overflow" align="inline-control">
        <LineCommentAction side="after" line={123456} />
      </CatalogExample>
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireLineCommentActionDemo(root: HTMLElement) {
  const before = wireDemoAction(root, 'discussion-add:before:12', () => {
    chosen.value = 'Before line 12';
  });
  const after = wireDemoAction(root, 'discussion-add:after:14', () => {
    chosen.value = 'After line 14';
  });
  const overflow = wireDemoAction(root, 'discussion-add:after:123456', () => {
    chosen.value = 'After line 123456';
  });
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    chosen.value = '';
  });
  return () => {
    before();
    after();
    overflow();
    reset();
  };
}
