import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';

import { createHandoffState } from '../../../components/handoff/handoff-state.js';
import { ShareMenu, wireShareMenu } from '../../../components/handoff/share-menu.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-share-menu';
const source = { kind: 'paths', before: 'before', after: 'after' } as const;
const state = createHandoffState(
  () => Promise.resolve('Review instruction'),
  async (instruction) => {
    await instruction;
  },
);

export function ShareFeedbackMenuDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'share-feedback-menu' }}>
      {focusedExamples({
        populated: (
          <>
            <ShareMenu id={id} state={state} ready />
            <Text role="status">{state.status.value}</Text>
          </>
        ),
        overflow: <ShareMenu id={id} state={state} ready />,
        empty: <ShareMenu id={`${id}-empty`} state={state} ready={false} />,
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireShareFeedbackMenuDemo(root: HTMLElement) {
  const menu = wireShareMenu(
    root,
    id,
    state,
    () => source,
    () => Promise.resolve(true),
  );
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.status.value = '';
  });
  return () => {
    menu();
    reset();
  };
}
