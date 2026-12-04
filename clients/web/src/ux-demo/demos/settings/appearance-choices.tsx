import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { AppearanceChoices, wireAppearanceChoices } from '../../../components/settings/appearance-choices.js';
import { createAppearanceState } from '../../../components/settings/appearance-state.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'catalog-appearance-choices';
const action = `${id}:choose`;
const appearance = createAppearanceState(
  () => Promise.resolve('system'),
  () => Promise.resolve(),
);

export function AppearanceChoicesDemo() {
  return (
    <CatalogExampleStack label="Appearance Choices" rootAttributes={{ 'data-demo': 'appearance-choices' }}>
      <CatalogExample label="Color Scheme" viewport={{ width: 'compact' }}>
        <AppearanceChoices name={id} action={action} value={appearance.appearance.value} />
      </CatalogExample>
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireAppearanceChoicesDemo(root: HTMLElement) {
  const choices = wireAppearanceChoices(root, action, (value) => void appearance.choose(value));
  const reset = wireDemoAction(root, `${id}:reset`, () => void appearance.choose('system'));
  return () => {
    choices();
    reset();
    void appearance.choose('system');
  };
}
