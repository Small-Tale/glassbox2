import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { comparisonWidths, focusedCatalogStates } from './catalog-scenes.mjs';
import { comparisonScenes } from './comparison-scenes.mjs';
import { componentStates, schemes } from './scene.mjs';

const profiles = Object.keys(comparisonWidths);
const required = profiles.flatMap((profile) =>
  schemes.flatMap((scheme) => componentStates.map((state) => `${profile}/${scheme}/${state}`)),
);
const legacyCompositions = [
  'analysis-controls',
  'diff-find-controls',
  'media-diff',
  'review-discussion',
  'share-menu',
  'text-diff',
];

const diff = ['review-tour/diff', 'review-tour/comment', 'review-tour/dark'];
const discussion = ['review-comment/comment', 'review-tour/comment', 'review-tour/dark', 'review-handoff/share'];
const analysis = ['review-analysis/risk-note'];
const components = {
  'analysis-toolbar': analysis,
  'media-diff-view': ['image-comparison/images'],
  'discussion-inspector': [...discussion, ...analysis],
  'share-feedback-menu': ['review-handoff/share'],
  'source-context': ['review-tour/files', 'direct-comparison/direct-diff', 'review-tour/dark'],
  'symbol-outline-dialog': ['review-outline/symbols'],
  'text-diff-view': [...diff, ...analysis, 'direct-comparison/direct-diff'],
};

const flows = {
  'open-working-tree': ['review-tour/files'],
  'open-staged-unstaged-commit-range-or-branch': ['staged', 'unstaged', 'commit', 'range', 'branch'].map(
    (mode) => `workbench-git-modes/${mode}`,
  ),
  'open-difftool-review': ['workbench-difftool/diff'],
  'compare-files-directly': ['direct-comparison/direct-diff'],
  'compare-folders-directly': ['workbench-direct-folders/diff'],
  'browse-changed-files': ['review-tour/files'],
  'filter-changed-files': ['workbench-review-tools/filtered'],
  'visit-files-with-history': ['workbench-review-tools/history'],
  'mark-file-reviewed': ['workbench-review-tools/reviewed'],
  'read-a-split-diff': ['review-tour/diff'],
  'read-an-inline-diff': ['workbench-review-tools/inline'],
  'wait-for-open-comparison': ['workbench-loading-wide-light/loading'],
  'open-an-unchanged-comparison': ['workbench-empty-wide-light/empty'],
  'handle-a-repository-open-error': ['workbench-source-recovery/error', 'workbench-source-recovery/recovered'],
  'reveal-unchanged-context': ['workbench-context-and-definition/context'],
  'find-in-diff': ['workbench-review-tools/find'],
  'compare-images': ['image-comparison/images'],
  'zoom-pan-and-focus-an-image': ['zoomed', 'panned', 'focused'].map((state) => `workbench-image-gestures/${state}`),
  'render-a-diagram': ['workbench-render-diagram/diagram'],
  'jump-to-a-definition': ['workbench-context-and-definition/definition'],
  'browse-symbol-outline': ['review-outline/symbols'],
  'follow-a-cited-commit': ['workbench-cited-commit/commit'],
  'order-files-by-risk': analysis,
  'order-files-by-narrative': ['workbench-narrative-order/narrative'],
  'read-code-guidance': ['workbench-analysis-settings/guidance'],
  'choose-provider-and-model': ['workbench-analysis-settings/model'],
  'write-a-line-comment': discussion,
  'comment-on-an-image-region': ['workbench-image-comment/region'],
  'reply-or-resolve-a-thread': ['workbench-discussion-actions/reply'],
  'move-or-reanchor-a-thread': ['workbench-discussion-actions/moved'],
  'preview-or-open-an-attachment': ['workbench-publish-feedback/attachment'],
  'open-feedback-sharing': ['review-handoff/share'],
  'publish-or-send-feedback': ['workbench-publish-feedback/published'],
  'reopen-or-delete-a-saved-review': ['workbench-saved-review/restored'],
  'manage-feedback-storage': ['workbench-storage/usage', 'workbench-storage/confirm'],
  'configure-renderers': ['workbench-renderer-settings/status'],
  'change-appearance': ['review-tour/dark'],
};

const frames = new Map();
const catalogEvidence = new Map();
const knownFrames = new Set();
for (const scene of comparisonScenes) {
  const profile = scene.viewport.width >= 1080 ? 'wide' : scene.viewport.width >= 730 ? 'medium' : 'narrow';
  let scheme = scene.scheme;
  for (const frame of scene.frames) {
    const reference = `${scene.id}/${frame.name}`;
    if (knownFrames.has(reference)) throw new Error(`Duplicate capture frame: ${reference}`);
    knownFrames.add(reference);
    if (scene.catalog === undefined) {
      for (const step of frame.steps) if (step.action === 'appearance') scheme = step.scheme;
      frames.set(reference, `${profile}/${scheme}/${frame.state ?? 'populated'}`);
    } else {
      const key = `${profile}/${scheme}/${frame.name}`;
      const evidence = catalogEvidence.get(scene.catalog) ?? [];
      evidence.push({ frame: reference, example: frame.example, profile: key, kind: frame.evidence });
      catalogEvidence.set(scene.catalog, evidence);
    }
  }
}

function componentCoverage(id) {
  const alwaysVisible = id === 'review-workbench' || id === 'review-navigator';
  const workbench = alwaysVisible ? [...frames.keys()] : (components[id] ?? []);
  const catalog = catalogEvidence.get(id) ?? [];
  const captured = [...workbench, ...catalog.map(({ frame }) => frame)];
  const evidence = new Set([...workbench.map((frame) => frames.get(frame)), ...catalog.map(({ profile }) => profile)]);
  const states = focusedCatalogStates[id];
  const applicable =
    states === undefined
      ? required
      : required.filter((profile) => ['populated', 'overflow', ...states].includes(profile.split('/')[2]));
  return { id, captured, catalog, missing: applicable.filter((profile) => !evidence.has(profile)) };
}

const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } });
const catalog = JSON.parse(await readFile(new URL('../component-catalog.json', import.meta.url), 'utf8'));
const catalogIds = new Set(catalog.entries.map(({ id }) => id));
for (const id of catalogEvidence.keys()) {
  if (!catalogIds.has(id) && !legacyCompositions.includes(id)) {
    throw new Error(`Coverage references unknown catalog component: ${id}`);
  }
}
const componentRows = catalog.entries.map(({ id }) => componentCoverage(id));
const flowRows = Object.entries(flows).map(([id, captured]) => ({ id, captured }));
const unknownFrames = new Set(
  [...componentRows, ...flowRows].flatMap(({ captured }) => captured).filter((frame) => !knownFrames.has(frame)),
);
if (unknownFrames.size > 0) throw new Error(`Coverage references missing scenes: ${[...unknownFrames].join(', ')}`);
const missing = {
  components: componentRows.filter(({ captured }) => captured.length === 0).map(({ id }) => id),
  flows: flowRows.filter(({ captured }) => captured.length === 0).map(({ id }) => id),
  componentProfiles: componentRows.reduce((total, row) => total + row.missing.length, 0),
};
console.log(JSON.stringify({ required, components: componentRows, flows: flowRows, missing }, null, 2));
if (values.check && (missing.flows.length > 0 || missing.componentProfiles > 0)) process.exitCode = 1;
