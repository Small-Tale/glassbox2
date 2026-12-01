import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { Toolbar } from '@kerfjs/ui/toolbar';
import { signal } from 'kerfjs';

import { AnalysisSettingsAction } from '../../../components/settings/analysis-settings-action.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'focused-analysis-settings-action';
const activated = signal(false);

export function AnalysisSettingsActionDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'analysis-settings-action' }}>
      {focusedExamples({
        populated: (
          <>
            <Toolbar label="AI Settings" trailing={<AnalysisSettingsAction id={id} />} />
            <Text role="status" controlMargins="rl">
              {activated.value ? 'Open action dispatched.' : 'Ready.'}
            </Text>
          </>
        ),
        overflow: <Toolbar label="AI Settings" trailing={<AnalysisSettingsAction id={id} />} />,
        viewport: { width: 'compact' },
      })}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireAnalysisSettingsActionDemo(root: HTMLElement) {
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
