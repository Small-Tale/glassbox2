import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { Toolbar } from '@kerfjs/ui/toolbar';
import { signal } from 'kerfjs';

import { StorageAction } from '../../../components/settings/storage-action.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-storage-action';
const activated = signal(false);

export function StorageActionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'storage-action' }}>
      {focusedExamples({
        populated: (
          <>
            <Toolbar label="Feedback Storage" trailing={<StorageAction id={id} />} />
            <Text role="status">{activated.value ? 'Open action dispatched.' : 'Ready.'}</Text>
          </>
        ),
        overflow: <Toolbar label="Feedback Storage" trailing={<StorageAction id={id} />} />,
        viewport: { width: 'compact' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireStorageActionDemo(root: HTMLElement) {
  const action = wireDemoAction(root, `${id}:open`, () => {
    activated.value = true;
  });
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    activated.value = false;
  });
  return () => {
    action();
    reset();
  };
}
