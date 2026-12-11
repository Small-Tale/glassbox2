import { catalogEntryId, type CatalogPackage, composeCatalog } from '@kerfjs/ui/catalog';
import { kerfCatalogPackage } from '@kerfjs/ui/catalog-library';
import { catalogResources } from '@kerfjs/ui/catalog-resources';
import type { SafeHtml } from 'kerfjs';

import metadata from '../../component-catalog.json';
import { AnalysisContextDemo } from './demos/analysis/analysis-context.js';
import { AnalysisControlsDemo } from './demos/analysis/analysis-controls.js';
import { AnalysisToolbarDemo } from './demos/analysis/analysis-toolbar.js';
import { ComparisonToolsMenuDemo } from './demos/diff/comparison-tools-menu.js';
import { ContextExpanderDemo } from './demos/diff/context-expander.js';
import { DiffCellDemo } from './demos/diff/diff-cell.js';
import { DiffFindControlsDemo } from './demos/diff/diff-find-controls.js';
import { DiffFindFieldDemo } from './demos/diff/diff-find-field.js';
import { MediaDiffDemo } from './demos/diff/media-diff.js';
import { MediaDiffToolbarDemo } from './demos/diff/media-diff-toolbar.js';
import { MediaDiffViewDemo } from './demos/diff/media-diff-view.js';
import { RegisteredPreviewDemo } from './demos/diff/registered-preview.js';
import { TextDiffDemo } from './demos/diff/text-diff.js';
import { TextDiffToolbarDemo } from './demos/diff/text-diff-toolbar.js';
import { TextDiffViewDemo } from './demos/diff/text-diff-view.js';
import { DiscussionDemo } from './demos/discussion/discussion.js';
import { DiscussionInspectorDemo } from './demos/discussion/discussion-inspector.js';
import { LineDiscussionDemo } from './demos/discussion/line-discussion.js';
import { RelocationOfferDemo } from './demos/discussion/relocation-offer.js';
import { SavedReviewDialogDemo } from './demos/discussion/saved-review-dialog.js';
import { ThreadLabelsDemo } from './demos/discussion/thread-labels.js';
import { ExportDialogDemo } from './demos/handoff/export-dialog.js';
import { ShareFeedbackMenuDemo } from './demos/handoff/share-feedback-menu.js';
import { ShareMenuDemo } from './demos/handoff/share-menu.js';
import { ShareStatusDemo } from './demos/handoff/share-status.js';
import { ReviewNavigatorDemo } from './demos/review/review-navigator.js';
import { ReviewWorkbenchDemo } from './demos/review/review-workbench.js';
import { SelectedFilesViewDemo } from './demos/review/selected-files-view.js';
import { SourceContextDemo } from './demos/review/source-context.js';
import { SourceDialogDemo } from './demos/review/source-dialog.js';
import { SourceFormDemo } from './demos/review/source-form.js';
import { SymbolOutlineActionDemo } from './demos/review/symbol-outline-action.js';
import { SymbolOutlineBodyDemo } from './demos/review/symbol-outline-body.js';
import { SymbolOutlineDialogDemo } from './demos/review/symbol-outline-dialog.js';
import { AnalysisSettingsActionDemo } from './demos/settings/analysis-settings-action.js';
import { AnalysisSettingsDialogDemo } from './demos/settings/analysis-settings-dialog.js';
import { AppearanceChoicesDemo } from './demos/settings/appearance-choices.js';
import { AppearanceMenuDemo } from './demos/settings/appearance-menu.js';
import { CodeGuidanceSettingsDemo } from './demos/settings/code-guidance-settings.js';
import { PluginRegistrySettingsDemo } from './demos/settings/plugin-registry-settings.js';
import { RendererActionDemo } from './demos/settings/renderer-action.js';
import { RendererDialogDemo } from './demos/settings/renderer-dialog.js';
import { RendererStatusDemo } from './demos/settings/renderer-status.js';
import { SettingsViewDemo } from './demos/settings/settings-view.js';
import { StorageActionDemo } from './demos/settings/storage-action.js';
import { StorageDialogDemo } from './demos/settings/storage-dialog.js';

export const componentDemos = {
  'source-context': SourceContextDemo,
  'appearance-choices': AppearanceChoicesDemo,
  'appearance-menu': AppearanceMenuDemo,
  'settings-view': SettingsViewDemo,
  'analysis-settings-dialog': AnalysisSettingsDialogDemo,
  'code-guidance-settings': CodeGuidanceSettingsDemo,
  'context-expander': ContextExpanderDemo,
  'diff-find-controls': DiffFindControlsDemo,
  'text-diff': TextDiffDemo,
  'comparison-tools-menu': ComparisonToolsMenuDemo,
  'media-diff': MediaDiffDemo,
  'registered-preview': RegisteredPreviewDemo,
  'analysis-controls': AnalysisControlsDemo,
  'review-discussion': DiscussionDemo,
  'relocation-offer': RelocationOfferDemo,
  'saved-review-dialog': SavedReviewDialogDemo,
  'share-menu': ShareMenuDemo,
  'export-dialog': ExportDialogDemo,
  'renderer-dialog': RendererDialogDemo,
  'plugin-registry-settings': PluginRegistrySettingsDemo,
  'symbol-outline-dialog': SymbolOutlineDialogDemo,
  'storage-dialog': StorageDialogDemo,
  'review-navigator': ReviewNavigatorDemo,
  'selected-files-view': SelectedFilesViewDemo,
  'review-workbench': ReviewWorkbenchDemo,
  'analysis-settings-action': AnalysisSettingsActionDemo,
  'renderer-action': RendererActionDemo,
  'storage-action': StorageActionDemo,
  'symbol-outline-action': SymbolOutlineActionDemo,
  'thread-labels': ThreadLabelsDemo,
  'line-discussion': LineDiscussionDemo,
  'diff-cell': DiffCellDemo,
  'text-diff-toolbar': TextDiffToolbarDemo,
  'media-diff-toolbar': MediaDiffToolbarDemo,
  'share-status': ShareStatusDemo,
  'source-form': SourceFormDemo,
  'source-dialog': SourceDialogDemo,
  'renderer-status': RendererStatusDemo,
  'symbol-outline-body': SymbolOutlineBodyDemo,
  'analysis-context': AnalysisContextDemo,
  'text-diff-view': TextDiffViewDemo,
  'media-diff-view': MediaDiffViewDemo,
  'analysis-toolbar': AnalysisToolbarDemo,
  'discussion-inspector': DiscussionInspectorDemo,
  'share-feedback-menu': ShareFeedbackMenuDemo,
  'diff-find-field': DiffFindFieldDemo,
} satisfies Record<string, () => SafeHtml>;

export type DemoId = keyof typeof componentDemos;

function isDemoId(value: string): value is DemoId {
  return Object.hasOwn(componentDemos, value);
}

const groups = [
  { category: 'Review Workbench', folder: 'review' },
  { category: 'Comparison', folder: 'diff' },
  { category: 'Analysis', folder: 'analysis' },
  { category: 'Discussion', folder: 'discussion' },
  { category: 'Handoff', folder: 'handoff' },
  { category: 'Settings', folder: 'settings' },
];

const repository = 'https://github.com/Small-Tale/glassbox2/blob/main/clients/web/';
const sourceLink = (path: string) => ({ href: new URL(path, repository).href, detail: path });
const compositions = [
  {
    id: 'analysis-controls',
    name: 'Review Analysis',
    kind: 'composition',
    purpose: 'Show analysis toggles alongside the status and guidance they drive.',
    uses: ['analysis-toolbar', 'analysis-context'],
    source: 'src/components/analysis/analysis-controls.tsx',
    demoSource: 'src/ux-demo/demos/analysis/analysis-controls.tsx',
    documentation: 'docs/ui-conventions.md',
  },
  {
    id: 'diff-find-controls',
    name: 'Find in a Text Diff',
    kind: 'composition',
    purpose: 'Use Find controls with the lines and highlights they navigate.',
    uses: ['diff-find-field', 'text-diff-view', 'text-diff-toolbar'],
    source: 'src/components/diff/diff-find-controls.tsx',
    demoSource: 'src/ux-demo/demos/diff/diff-find-controls.tsx',
    documentation: 'docs/ui-conventions.md',
  },
  {
    id: 'text-diff',
    name: 'Text Review',
    kind: 'composition',
    purpose: 'Review a text diff with its toolbar, context expansion, and inline discussion.',
    uses: [
      'text-diff-view',
      'text-diff-toolbar',
      'diff-find-field',
      'line-discussion',
      'review-workbench',
      'source-context',
    ],
    source: 'src/components/diff/text-diff.tsx',
    demoSource: 'src/ux-demo/demos/diff/text-diff.tsx',
    documentation: 'docs/ui-conventions.md',
  },
  {
    id: 'media-diff',
    name: 'Image Review',
    kind: 'composition',
    purpose: 'Review images with the media toolbar and comparison pane.',
    uses: ['media-diff-view', 'media-diff-toolbar', 'review-workbench', 'source-context'],
    source: 'src/components/diff/media-diff.tsx',
    demoSource: 'src/ux-demo/demos/diff/media-diff.tsx',
    documentation: 'docs/ui-conventions.md',
  },
  {
    id: 'review-discussion',
    name: 'Review Discussion',
    kind: 'composition',
    purpose: 'Follow a line discussion into the contextual inspector and back.',
    uses: ['discussion-inspector', 'line-discussion', 'thread-labels'],
    source: 'src/components/discussion/discussion-inspector.tsx',
    demoSource: 'src/ux-demo/demos/discussion/discussion.tsx',
    documentation: 'docs/ui-conventions.md',
  },
  {
    id: 'share-menu',
    name: 'Share Feedback',
    kind: 'composition',
    purpose: 'Show the share menu with the status of its copy action.',
    uses: ['share-feedback-menu', 'share-status'],
    source: 'src/components/handoff/share-menu.tsx',
    demoSource: 'src/ux-demo/demos/handoff/share-menu.tsx',
    documentation: 'docs/ui-conventions.md',
  },
];

const localIds = new Set(metadata.entries.map(({ id }) => id));

// HS2-S9EG8B: Glassbox publishes one catalog package and imports Kerf's own library catalog, so Kerf
// composes the navigation groups and the Uses / Used by relationships, including the transitive libraries.
export const glassboxCatalog: CatalogPackage = {
  package: metadata.package,
  label: 'Glassbox',
  imports: [kerfCatalogPackage],
  entries: groups.flatMap(({ category, folder }) =>
    [...metadata.entries, ...compositions]
      .filter(({ source }) => source.startsWith(`src/components/${folder}/`))
      .sort(
        (first, second) =>
          Number(first.kind === 'composition') - Number(second.kind === 'composition') ||
          first.name.localeCompare(second.name),
      )
      .map(({ id, name, purpose, kind, uses, source, demoSource, documentation }) => ({
        id,
        name,
        category,
        description: purpose,
        tags: kind === 'composition' ? ['Composition'] : undefined,
        uses: uses.map((use) => (localIds.has(use) ? use : { package: kerfCatalogPackage.package, id: use })),
        resources: catalogResources({
          demoSource: sourceLink(demoSource),
          componentSource: sourceLink(source),
          guidance: sourceLink(documentation),
        }),
      })),
  ),
};

export const graph = composeCatalog(glassboxCatalog);
export const primarySections = graph.groups.find(({ id }) => id === glassboxCatalog.package)?.sections ?? [];
export const secondaryGroups = graph.groups.filter(({ id }) => id !== glassboxCatalog.package);
export const defaultEntry = catalogEntryId(glassboxCatalog.package, 'source-context');

/** Accepts a qualified route id or a bare Glassbox id from an older link. */
export function resolveCatalogId(value: string | null): string | undefined {
  if (value === null) return undefined;
  if (graph.entries.has(value)) return value;
  const local = catalogEntryId(glassboxCatalog.package, value);
  return graph.entries.has(local) ? local : undefined;
}

export function demoIdOf(id: string): DemoId | undefined {
  const entry = graph.entries.get(id);
  if (entry?.package !== glassboxCatalog.package) return undefined;
  const local = id.slice(entry.package.length + 1);
  return isDemoId(local) ? local : undefined;
}
