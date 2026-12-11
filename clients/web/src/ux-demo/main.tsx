import '@kerfjs/ui/catalog.css';
import '@kerfjs/ui/document.css';
import '@kerfjs/ui/layout.css';
import '@kerfjs/ui/popup-menu/register';
import './style.css';

import { Catalog, type CatalogBackgroundStyle, CatalogExample } from '@kerfjs/ui/catalog';
import { Pane } from '@kerfjs/ui/pane';
import { Text } from '@kerfjs/ui/text';
import { wireCatalog } from '@kerfjs/ui/wire-catalog';
import { wireToolbarVisibility } from '@kerfjs/ui/wire-toolbar-visibility';
import { effect, mount, signal } from 'kerfjs';

import {
  componentDemos,
  defaultEntry,
  type DemoId,
  demoIdOf,
  graph,
  primarySections,
  resolveCatalogId,
  secondaryGroups,
} from './catalog.js';
import { wireAnalysisContextDemo } from './demos/analysis/analysis-context.js';
import { wireAnalysisControlsDemo } from './demos/analysis/analysis-controls.js';
import { wireAnalysisToolbarDemo } from './demos/analysis/analysis-toolbar.js';
import { wireComparisonToolsMenuDemo } from './demos/diff/comparison-tools-menu.js';
import { wireDiffFindControlsDemo } from './demos/diff/diff-find-controls.js';
import { wireDiffFindFieldDemo } from './demos/diff/diff-find-field.js';
import { wireMediaDiffDemo } from './demos/diff/media-diff.js';
import { wireMediaDiffToolbarDemo } from './demos/diff/media-diff-toolbar.js';
import { wireMediaDiffViewDemo } from './demos/diff/media-diff-view.js';
import { wireRegisteredPreviewDemo } from './demos/diff/registered-preview.js';
import { wireTextDiffDemo } from './demos/diff/text-diff.js';
import { wireTextDiffToolbarDemo } from './demos/diff/text-diff-toolbar.js';
import { wireTextDiffViewDemo } from './demos/diff/text-diff-view.js';
import { wireDiscussionDemo } from './demos/discussion/discussion.js';
import { wireDiscussionInspectorDemo } from './demos/discussion/discussion-inspector.js';
import { wireLineDiscussionDemo } from './demos/discussion/line-discussion.js';
import { wireSavedReviewDialogDemo } from './demos/discussion/saved-review-dialog.js';
import { wireExportDialogDemo } from './demos/handoff/export-dialog.js';
import { wireShareFeedbackMenuDemo } from './demos/handoff/share-feedback-menu.js';
import { wireShareMenuDemo } from './demos/handoff/share-menu.js';
import { wireReviewNavigatorDemo } from './demos/review/review-navigator.js';
import { wireReviewWorkbenchDemo } from './demos/review/review-workbench.js';
import { wireSelectedFilesViewDemo } from './demos/review/selected-files-view.js';
import { wireSourceDialogDemo } from './demos/review/source-dialog.js';
import { wireSourceFormDemo } from './demos/review/source-form.js';
import { wireSymbolOutlineActionDemo } from './demos/review/symbol-outline-action.js';
import { wireSymbolOutlineBodyDemo } from './demos/review/symbol-outline-body.js';
import { wireSymbolOutlineDemo } from './demos/review/symbol-outline-dialog.js';
import { wireAnalysisSettingsActionDemo } from './demos/settings/analysis-settings-action.js';
import { wireAnalysisSettingsDialogDemo } from './demos/settings/analysis-settings-dialog.js';
import { wireAppearanceChoicesDemo } from './demos/settings/appearance-choices.js';
import { wireAppearanceMenuDemo } from './demos/settings/appearance-menu.js';
import { wireCodeGuidanceSettingsDemo } from './demos/settings/code-guidance-settings.js';
import { wirePluginRegistrySettingsDemo } from './demos/settings/plugin-registry-settings.js';
import { wireRendererActionDemo } from './demos/settings/renderer-action.js';
import { wireRendererDialogDemo } from './demos/settings/renderer-dialog.js';
import { wireRendererStatusDemo } from './demos/settings/renderer-status.js';
import { wireSettingsViewDemo } from './demos/settings/settings-view.js';
import { wireStorageActionDemo } from './demos/settings/storage-action.js';
import { wireStorageDialogDemo } from './demos/settings/storage-dialog.js';

const urlParam = 'component';
const params = new URLSearchParams(location.search);
// HS2-S9EG8B: ids are qualified by Kerf's composed catalog; a bare Glassbox id from an older link still resolves.
const initial = resolveCatalogId(params.get(urlParam)) ?? defaultEntry;
const comparisonDemo = params.get('comparison') === '1' ? demoIdOf(initial) : undefined;
const active = signal(initial);
const expandedGroups = signal<ReadonlySet<string>>(new Set([graph.entries.get(initial)?.package ?? '']));
const showDiscouraged = signal(false);
const discouragedGroup = '@awesome.me/webawesome';
const theme = signal<'light' | 'dark'>(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const contrast = signal(false);
const reducedMotion = signal(false);
const background = signal<CatalogBackgroundStyle>('checkerboard');
const collapsed = signal(false);
const uxReviewProject = signal<string | undefined>(undefined);
const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root.');

void effect(() => {
  const page = document.documentElement;
  page.dataset.kuiScheme = theme.value;
  // HS2-T9J9BE: Kerf's shared increased-contrast preview; the OS `prefers-contrast` behavior stays active.
  if (contrast.value) page.dataset.kuiContrast = 'more';
  else delete page.dataset.kuiContrast;
  page.classList.toggle('catalog-reduced-motion', reducedMotion.value);
});

mount(root, () => {
  if (comparisonDemo !== undefined) {
    return <Pane fill>{componentDemos[comparisonDemo]()}</Pane>;
  }
  const id = active.value;
  const demo = demoIdOf(id);
  return (
    <Catalog
      brand={{ title: 'Glassbox', subtitle: 'Component Catalog' }}
      sections={primarySections}
      active={id}
      secondarySections={secondaryGroups.map((group) => ({
        ...group,
        collapsible: true,
        expanded: expandedGroups.value.has(group.id),
        tagFilter:
          group.id === discouragedGroup
            ? { tag: 'Discouraged', label: 'Show Discouraged', show: showDiscouraged.value }
            : undefined,
      }))}
      content={
        demo === undefined ? (
          <CatalogExample label="Library Reference">
            <Text>This library entry has no Glassbox preview. Its demo, source and guidance are linked below.</Text>
          </CatalogExample>
        ) : (
          componentDemos[demo]()
        )
      }
      collapsed={collapsed.value}
      theme={theme.value}
      increasedContrast={contrast.value}
      reducedMotion={reducedMotion.value}
      backgroundControl
      backgroundStyle={background.value}
      uxReview={uxReviewProject.value === undefined ? undefined : { projectDirectory: uxReviewProject.value }}
    />
  );
});
void wireCatalog(root, {
  onUxReviewProject: (directory) => {
    uxReviewProject.value = directory;
  },
  onSelect: (id) => {
    const owner = graph.entries.get(id)?.package;
    if (owner === undefined) return;
    if (!expandedGroups.peek().has(owner)) expandedGroups.value = new Set([...expandedGroups.peek(), owner]);
    active.value = id;
  },
  onToggleSecondary: (id) => {
    if (id === undefined) return;
    const next = new Set(expandedGroups.peek());
    if (!next.delete(id)) next.add(id);
    expandedGroups.value = next;
  },
  onToggleSecondaryFilter: (show) => {
    showDiscouraged.value = show;
  },
  onToggleSidebar: () => {
    collapsed.value = !collapsed.value;
  },
  onToggleTheme: () => {
    theme.value = theme.value === 'light' ? 'dark' : 'light';
  },
  onToggleContrast: () => {
    contrast.value = !contrast.value;
  },
  onToggleMotion: () => {
    reducedMotion.value = !reducedMotion.value;
  },
  onSelectBackground: (style) => {
    background.value = style;
  },
  urlParam,
  revealSelection: true,
  collapsed,
});

void wireReviewWorkbenchDemo(root);

void wireReviewNavigatorDemo(root);
void wireSelectedFilesViewDemo(root);

void wireDiffFindControlsDemo(root);
void wireMediaDiffDemo(root);

void wireAnalysisControlsDemo(root);

void wireSavedReviewDialogDemo(root);

void wireShareMenuDemo(root);
void wireComparisonToolsMenuDemo(root);
void wireToolbarVisibility(root);

void wireExportDialogDemo(root);

void wireAppearanceMenuDemo(root);
void wireAnalysisSettingsDialogDemo(root);
void wireCodeGuidanceSettingsDemo(root);

void wireRendererDialogDemo(root);
void wireSymbolOutlineDemo(root);
void wireStorageDialogDemo(root);

const demoWiring: Partial<Record<DemoId, (element: HTMLElement) => () => void>> = {
  'settings-view': wireSettingsViewDemo,
  'appearance-choices': wireAppearanceChoicesDemo,
  'text-diff': wireTextDiffDemo,
  'review-discussion': wireDiscussionDemo,
  'analysis-settings-action': wireAnalysisSettingsActionDemo,
  'renderer-action': wireRendererActionDemo,
  'storage-action': wireStorageActionDemo,
  'symbol-outline-action': wireSymbolOutlineActionDemo,
  'line-discussion': wireLineDiscussionDemo,
  'text-diff-toolbar': wireTextDiffToolbarDemo,
  'text-diff-view': wireTextDiffViewDemo,
  'media-diff-toolbar': wireMediaDiffToolbarDemo,
  'source-form': wireSourceFormDemo,
  'source-dialog': wireSourceDialogDemo,
  'renderer-status': wireRendererStatusDemo,
  'symbol-outline-body': wireSymbolOutlineBodyDemo,
  'analysis-context': wireAnalysisContextDemo,
  'registered-preview': wireRegisteredPreviewDemo,
  'media-diff-view': wireMediaDiffViewDemo,
  'analysis-toolbar': wireAnalysisToolbarDemo,
  'discussion-inspector': wireDiscussionInspectorDemo,
  'plugin-registry-settings': wirePluginRegistrySettingsDemo,
  'share-feedback-menu': wireShareFeedbackMenuDemo,
  'diff-find-field': wireDiffFindFieldDemo,
};

void effect(() => {
  const demo = comparisonDemo ?? demoIdOf(active.value);
  const wire = demo === undefined ? undefined : demoWiring[demo];
  if (wire === undefined) return;
  let dispose: (() => void) | undefined;
  let cancelled = false;
  queueMicrotask(() => {
    if (!cancelled) dispose = wire(root);
  });
  return () => {
    cancelled = true;
    dispose?.();
  };
});
