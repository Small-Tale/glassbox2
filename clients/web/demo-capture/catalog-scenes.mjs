import { schemes, validateScene } from './scene.mjs';

export const comparisonWidths = { wide: 1440, medium: 900, narrow: 400 };

// Each value names a real CatalogExample. Context fixtures for a static component
// are explicit, so the report can distinguish them from a component-owned state.
const comparisonContext = {
  empty: ['No File Selected', 'context'],
  loading: ['Reading the Selected File', 'context'],
  error: ['Selected File Unavailable', 'context'],
};
const examples = {
  'plugin-registry-settings': {
    populated: 'Installed Plugins',
    empty: 'No Plugins Installed',
    loading: 'Loading Registry',
    error: 'Registry Error',
    overflow: 'Long Executable Path',
  },
  'registered-preview': {
    populated: 'Static Report',
    empty: 'No Association',
    loading: 'Rendering Preview',
    error: 'Preview Unavailable',
    overflow: 'Long Attachment Name',
  },
  'source-context': {
    populated: 'Git Working Tree',
    empty: ['No Review Source', 'context'],
    loading: ['Opening a Review Source', 'context'],
    error: ['Review Source Unavailable', 'context'],
    overflow: 'Long Review Source',
  },
  'appearance-menu': {
    populated: 'Appearance Menu',
    empty: 'No Saved Appearance',
    loading: ['Reading Appearance', 'context'],
    error: 'Appearance Read Error',
    overflow: 'Long Appearance Status',
  },
  'analysis-controls': {
    populated: 'Independent Review Controls',
    empty: 'No Analysis Requested',
    loading: 'Starting Analysis',
    error: 'Analysis Provider Unavailable',
    overflow: 'Long Guidance Step',
  },
  'analysis-settings-dialog': {
    populated: 'Ordered Backups With Their Own Models',
    empty: 'No Available Providers',
    loading: 'Reading AI Tools',
    error: 'AI Tools Read Error',
    overflow: 'Long Provider Name',
  },
  // GB2-0YE5RK: the topic labels are fixed, so the full list is also the longest content.
  'code-guidance-settings': {
    populated: 'Some Topics',
    empty: 'No Topics',
    loading: 'Reading Code Guidance',
    error: 'Code Guidance Read Error',
    overflow: 'Every Topic',
  },
  'comparison-tools-menu': { populated: 'Narrow Toolbar', ...comparisonContext, overflow: 'Long Tool Labels' },
  'context-expander': {
    populated: 'Between Hunks',
    empty: ['All Context Visible', 'context'],
    loading: 'Loading',
    error: 'Source Changed',
    overflow: 'Long Recovery Message',
  },
  'diff-find-controls': {
    populated: 'Find in a Diff',
    ...comparisonContext,
    empty: 'Find in a Diff',
    overflow: 'Find in a Diff',
  },
  'export-dialog': {
    populated: 'Full Review Delivery',
    empty: 'No Review Feedback',
    loading: 'Finding the Hot Sheet Project',
    error: 'Hot Sheet Project Error',
    overflow: 'Long Hot Sheet Project Name',
  },
  'media-diff': { populated: 'Image Review', ...comparisonContext, overflow: 'Zoomed Image' },
  'relocation-offer': {
    populated: 'One Match',
    loading: 'Looking',
    empty: 'No Match',
    error: 'Text Not Recorded',
    overflow: 'More Than One Match',
  },
  'renderer-dialog': {
    populated: 'Local Adapter Needing Setup',
    empty: 'No Renderer Configured',
    loading: 'Checking Renderer Readiness',
    error: 'Renderer Readiness Error',
    overflow: 'Long Renderer Path',
  },
  'review-discussion': {
    populated: 'Independent Threads on One Line',
    empty: ['No Selected Discussion', 'context'],
    loading: ['Reading Discussions', 'context'],
    error: ['Discussions Unavailable', 'context'],
    overflow: 'Long Discussion Preview',
  },
  'review-navigator': { populated: 'Git Changed Files', empty: 'Unchanged Comparison' },
  'review-workbench': { populated: 'Responsive Workbench' },
  'saved-review-dialog': {
    populated: 'Reopen and Find Stale Discussions',
    empty: 'No Saved Reviews',
    loading: 'Loading Saved Reviews',
    error: 'Saved Reviews Read Error',
    overflow: 'Long Saved Review Name',
  },
  'source-dialog': {
    empty: 'Empty Comparison',
    populated: 'Git Repository',
    overflow: 'Long Source Paths',
    error: 'Unavailable Repository',
    loading: 'Opening a Repository',
  },
  'share-menu': {
    populated: 'Review Open',
    empty: 'No Review Open',
    loading: 'Preparing an AI Instruction',
    error: 'AI Instruction Error',
    overflow: 'Long Handoff Status',
  },
  'storage-dialog': {
    populated: 'Usage and Cleanup',
    empty: 'No Saved Reviews',
    loading: 'Loading Storage Usage',
    error: 'Storage Read Error',
    overflow: 'Long Project Name',
  },
  'symbol-outline-dialog': {
    populated: 'Both Sides',
    empty: 'No Declarations',
    loading: 'Reading the Outline',
    error: 'Outline Read Error',
    overflow: 'Long Declaration Name',
  },
  'text-diff': { populated: 'Text Review', ...comparisonContext, overflow: 'Long Unwrapped Line' },
};

// Capture the real states supported by each focused component at every viewport and scheme.
export const focusedCatalogStates = {
  'appearance-choices': [],
  'analysis-settings-action': [],
  'renderer-action': [],
  'storage-action': [],
  'symbol-outline-action': ['empty'],
  'thread-labels': [],
  'line-discussion': [],
  'diff-cell': ['empty'],
  'text-diff-toolbar': [],
  'media-diff-toolbar': [],
  'share-status': ['empty', 'loading', 'error'],
  'source-form': ['empty', 'loading', 'error'],
  'renderer-status': ['empty', 'error'],
  'symbol-outline-body': ['empty', 'loading', 'error'],
  'analysis-context': ['loading', 'error'],
  'text-diff-view': [],
  'media-diff-view': [],
  'analysis-toolbar': [],
  'discussion-inspector': [],
  'share-feedback-menu': ['empty'],
  'diff-find-field': [],
  'settings-view': [],
  'selected-files-view': ['loading', 'error'],
};

for (const [id, states] of Object.entries(focusedCatalogStates)) {
  examples[id] = {
    populated: 'Populated',
    ...Object.fromEntries(states.map((state) => [state, state[0].toUpperCase() + state.slice(1)])),
    overflow: 'Overflow',
  };
}
examples['appearance-choices'] = { populated: 'Color Scheme', overflow: 'Color Scheme' };
examples['settings-view'] = { populated: 'Settings Categories', overflow: 'Settings Categories' };
examples['selected-files-view'] = {
  populated: 'Several File Kinds',
  loading: 'Loading Files',
  error: 'Files That Could Not Open',
  overflow: 'More Files Below',
};

const menus = {
  'appearance-menu/populated': 'Appearance',
  'appearance-menu/empty': 'Appearance',
  'comparison-tools-menu/populated': 'More Tools',
  'comparison-tools-menu/overflow': 'More Tools',
  'share-menu/populated': 'Share Feedback',
};
const searches = {
  'diff-find-controls/populated': 'needle',
  'diff-find-controls/empty': 'unmatched',
  'diff-find-controls/overflow': 'compatibilitySummaryForReleaseCandidatesAcrossLongRunningReviewBranches',
};

export const catalogScenes = Object.entries(examples).flatMap(([catalog, specimens]) => {
  const frames = Object.entries(specimens).map(([name, specimen]) => {
    const [example, evidence = 'component'] = typeof specimen === 'string' ? [specimen] : specimen;
    const fixture = `${catalog}/${name}`;
    const dialog =
      catalog === 'source-dialog'
        ? {
            trigger: 'Choose Comparison',
            name: 'Comparison Source',
            submit: name === 'loading' || name === 'error' ? 'Open Comparison' : undefined,
          }
        : undefined;
    return { name, example, evidence, menu: menus[fixture], search: searches[fixture], dialog };
  });
  return Object.entries(comparisonWidths).flatMap(([profile, width]) =>
    schemes.map((scheme) =>
      validateScene({
        id: `catalog-${catalog}-${profile}-${scheme}`,
        title: `Catalog example for ${catalog}, ${profile} ${scheme}`,
        catalog,
        suites: ['comparison'],
        kind: 'catalog',
        viewport: { width, height: 1200 },
        scheme,
        frames,
      }),
    ),
  );
});
