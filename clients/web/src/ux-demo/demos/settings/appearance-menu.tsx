import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { EmptyState } from '@kerfjs/ui/empty-state';

import { AppearanceMenu, wireAppearanceMenu } from '../../../components/settings/appearance-menu.js';
import { createAppearanceState } from '../../../components/settings/appearance-state.js';

const id = 'catalog-appearance-menu';
const state = createAppearanceState(
  () => Promise.resolve('system'),
  () => Promise.resolve(),
);
const failed = createAppearanceState(
  () => Promise.reject(new Error('Settings unavailable.')),
  () => Promise.resolve(),
);
const fallback = createAppearanceState(
  () => Promise.resolve('system'),
  () => Promise.resolve(),
);
const longStatus = createAppearanceState(
  () => Promise.resolve('system'),
  () => Promise.resolve(),
);
longStatus.status.value =
  'Appearance could not be saved because another window updated the settings. Try selecting your theme again.';

export function AppearanceMenuDemo() {
  const selected = state.appearance.value;
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'appearance-menu' }}>
      <CatalogExample label="Appearance Menu" viewport={{ width: 'sidebar' }}>
        <div data-kui-scheme={selected === 'system' ? undefined : selected}>
          <AppearanceMenu id={id} state={state} />
        </div>
      </CatalogExample>
      <CatalogExample label="No Saved Appearance" viewport={{ width: 'sidebar' }}>
        <AppearanceMenu id={`${id}-system`} state={fallback} />
      </CatalogExample>
      <CatalogExample label="Reading Appearance" viewport={{ width: 'sidebar' }}>
        <EmptyState title="Loading Appearance" busy />
      </CatalogExample>
      <CatalogExample label="Appearance Read Error" align="glyph" viewport={{ width: 'sidebar' }}>
        <AppearanceMenu id={`${id}-error`} state={failed} />
      </CatalogExample>
      <CatalogExample label="Long Appearance Status" align="glyph" viewport={{ width: 'sidebar' }}>
        <AppearanceMenu id={`${id}-overflow`} state={longStatus} />
      </CatalogExample>
    </CatalogExampleStack>
  );
}

export function wireAppearanceMenuDemo(root: HTMLElement) {
  void failed.load();
  const stops = [
    wireAppearanceMenu(root, id, state),
    wireAppearanceMenu(root, `${id}-system`, fallback),
    wireAppearanceMenu(root, `${id}-error`, failed),
    wireAppearanceMenu(root, `${id}-overflow`, longStatus),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
