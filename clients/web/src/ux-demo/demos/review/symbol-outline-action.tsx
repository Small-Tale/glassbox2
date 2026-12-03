import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { Toolbar } from '@kerfjs/ui/toolbar';
import { signal } from 'kerfjs';

import { SymbolOutlineAction } from '../../../components/review/symbol-outline-action.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-symbol-outline-action';
const activated = signal(false);

export function SymbolOutlineActionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'symbol-outline-action' }}>
      {focusedExamples({
        populated: (
          <>
            <Toolbar label="Symbol Outline" trailing={<SymbolOutlineAction id={id} enabled />} />
            <Text role="status">{activated.value ? 'Open action dispatched.' : 'Ready.'}</Text>
          </>
        ),
        overflow: <Toolbar label="Symbol Outline" trailing={<SymbolOutlineAction id={id} enabled />} />,
        empty: <SymbolOutlineAction id="outline-disabled" enabled={false} />,
        loading: <SymbolOutlineAction id="outline-loading" enabled={false} disabledReason="Loading comparison" />,
        viewport: { width: 'compact' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireSymbolOutlineActionDemo(root: HTMLElement) {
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
