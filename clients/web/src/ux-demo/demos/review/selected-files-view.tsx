import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Pane } from '@kerfjs/ui/pane';

import { createAnalysisState } from '../../../components/analysis/analysis-state.js';
import { createTextDiffState } from '../../../components/diff/text-diff.js';
import type { FileContent } from '../../../components/diff/text-diff-model.js';
import type { Thread } from '../../../components/discussion/discussion-state.js';
import { createReviewSourceState, type ReviewFiles } from '../../../components/review/review-source.js';
import { createSelectedFiles } from '../../../components/review/selected-files.js';
import { SelectedFilesView, wireSelectedFilesView } from '../../../components/review/selected-files-view.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

// GB2-NXF851: deterministic files and content; nothing is fetched.
const line = (kind: 'context' | 'added' | 'removed', number: number, text: string) => ({
  kind,
  before_line: kind === 'added' ? null : number,
  after_line: kind === 'removed' ? null : number,
  text,
  ends_with_newline: true,
});
const textChange = (name: string): Extract<FileContent, { kind: 'text' }> => ({
  kind: 'text',
  revision: name,
  hunks: [
    {
      before_start: 1,
      before_count: 3,
      after_start: 1,
      after_count: 3,
      lines: [
        line('context', 1, `// ${name}`),
        line('removed', 2, 'export const limit = 10;'),
        line('added', 2, 'export const limit = 25;'),
        line('context', 3, 'export const enabled = true;'),
      ],
    },
  ],
});
// GB2-N7C83S: a synthetic thread under a card's changed line, as the cards show them.
const cardThread = (id: number, path: string, author: string, markdown: string): Thread => ({
  id,
  revision: 1,
  anchor: { path, side: 'after', revision: path, target: { kind: 'line', start: 2, end: 2 } },
  origin: { kind: 'reviewer', category: 'note' },
  opening: { author, markdown, attachments: [] },
  replies: [],
});
const cardThreads = new Map([
  ['src/bundle.ts', [cardThread(1, 'src/bundle.ts', 'Reviewer', 'Check the new limit against the importer.')]],
  ['src/settings.ts', [cardThread(2, 'src/settings.ts', 'You', 'The rename keeps the old import path working.')]],
]);
const mixed: ReviewFiles = {
  identity: 'Fieldnotes',
  branch: 'feature/review-bundles',
  comparison: 'Working tree',
  files: [
    { path: 'src/bundle.ts', previous_path: null, status: 'modified' },
    { path: 'src/settings.ts', previous_path: 'src/config.ts', status: 'renamed' },
    { path: 'assets/mark.svg', previous_path: null, status: 'modified' },
    { path: 'assets/archive.bin', previous_path: null, status: 'added' },
  ],
};
const many: ReviewFiles = {
  ...mixed,
  files: Array.from({ length: 14 }, (_, index) => ({
    path: `src/module-${String(index + 1).padStart(2, '0')}.ts`,
    previous_path: null,
    status: 'modified' as const,
  })),
};
const content = (path: string): FileContent =>
  path.endsWith('.bin')
    ? { kind: 'binary' }
    : path.endsWith('.svg')
      ? {
          kind: 'media',
          before: { content_type: 'image/svg+xml', size: 0, revision: 'before' },
          after: { content_type: 'image/svg+xml', size: 0, revision: 'after' },
        }
      : textChange(path);
// GB2-JP199Z: an image card shows both sides; the demo draws them instead of fetching them.
const mark = (fill: string, radius: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect width="240" height="120" fill="#f4f4f5"/><circle cx="120" cy="60" r="${radius}" fill="${fill}"/></svg>`;
const image: Parameters<typeof createSelectedFiles>[2] = (_selection, side, metadata) => {
  if (metadata === null) return Promise.resolve(null);
  const source = side === 'before' ? mark('#2563eb', 28) : mark('#16a34a', 44);
  return Promise.resolve({
    ...metadata,
    size: source.length,
    url: `data:image/svg+xml,${encodeURIComponent(source)}`,
    source,
  });
};

// GB2-2N5PPJ: a new file long enough that its card renders only the rows near the viewport.
const longChange: FileContent = {
  kind: 'text',
  revision: 'long',
  hunks: [
    {
      before_start: 0,
      before_count: 0,
      after_start: 1,
      after_count: 2000,
      lines: Array.from({ length: 2000 }, (_, index) =>
        line('added', index + 1, `export const entry${index + 1} = ${index + 1};`),
      ),
    },
  ],
};
const longFiles: ReviewFiles = {
  ...mixed,
  files: [
    { path: 'src/entries.ts', previous_path: null, status: 'added' },
    { path: 'src/bundle.ts', previous_path: null, status: 'modified' },
  ],
};

const mixedId = 'demo-selected-files';
const longId = 'demo-selected-files-long';
const manyId = 'demo-selected-files-many';
const loadingId = 'demo-selected-files-loading';
const errorId = 'demo-selected-files-error';
const text = createTextDiffState();
const mixedState = createReviewSourceState(mixed, () => Promise.resolve(mixed));
const mixedCards = createSelectedFiles(mixedState, ({ path }) => Promise.resolve(content(path)), image);
const manyState = createReviewSourceState(many, () => Promise.resolve(many));
const manyCards = createSelectedFiles(manyState, ({ path }) => Promise.resolve(content(path)));
const selectAll = (state: typeof mixedState, count: number) => () => {
  const files = Array.from({ length: count }, (_, index) => index);
  state.selected.value = 0;
  state.fileSelection.value = { files, anchor: 0, active: 0 };
};
const resetMixed = selectAll(mixedState, mixed.files.length);
const longState = createReviewSourceState(longFiles, () => Promise.resolve(longFiles));
const longCards = createSelectedFiles(longState, ({ path }) =>
  Promise.resolve(path === 'src/entries.ts' ? longChange : textChange(path)),
);
const resetLong = selectAll(longState, longFiles.files.length);
const resetMany = selectAll(manyState, many.files.length);
const pair = { ...mixed, files: mixed.files.slice(0, 2) };
const loadingState = createReviewSourceState(pair, () => Promise.resolve(pair));
// A host that has not answered yet.
const loadingCards = createSelectedFiles(loadingState, () => new Promise<FileContent>(() => undefined));
const errorState = createReviewSourceState(pair, () => Promise.resolve(pair));
const errorCards = createSelectedFiles(errorState, () =>
  Promise.reject(new Error('The changed-file list has changed. Open the comparison again.')),
);
// GB2-T8EFA6: Symbol Outline marks the declaration it showed in its card.
const declaredId = 'demo-selected-files-declaration';
const declaredState = createReviewSourceState(pair, () => Promise.resolve(pair));
const declaredCards = createSelectedFiles(declaredState, ({ path }) => Promise.resolve(textChange(path)));
const resetDeclared = () => {
  selectAll(declaredState, pair.files.length)();
  declaredCards.declaration.value = {
    path: 'src/bundle.ts',
    side: 'after',
    revision: 'after',
    diff_revision: 'demo',
    index: 0,
    line: 3,
    text: '',
  };
};
const resetLoading = selectAll(loadingState, pair.files.length);
const resetError = selectAll(errorState, pair.files.length);
const toolsId = 'demo-selected-files-tools';
const diagramPath = 'docs/flows/source-to-workbench-state-and-preview.dot';
const toolsFiles: ReviewFiles = {
  ...pair,
  files: [{ path: diagramPath, previous_path: null, status: 'modified' }, ...pair.files],
};
const toolsState = createReviewSourceState(toolsFiles, () => Promise.resolve(toolsFiles));
const toolsCards = createSelectedFiles(
  toolsState,
  ({ path }) => Promise.resolve({ ...textChange(path), diagram: path === diagramPath }),
  image,
  async (selection, _revision, abort) => {
    const metadata = { content_type: 'image/svg+xml', size: 0, revision: diagramPath };
    const [before, after] = await Promise.all([
      image(selection, 'before', metadata, abort),
      image(selection, 'after', metadata, abort),
    ]);
    return { before, after };
  },
);
const toolsAnalysis = createAnalysisState(() => undefined);
const resetTools = () => {
  selectAll(toolsState, toolsFiles.files.length)();
  toolsCards.resetCardTools();
  toolsAnalysis.modes.risk.enabled.value = true;
  toolsAnalysis.modes.risk.status.value = {
    id: 1,
    status: 'complete',
    result: {
      files: [
        { path: diagramPath, revision: diagramPath, analysis: { kind: 'risk', rationale: 'Check the changed route.' } },
      ],
      skipped: [],
    },
  };
  toolsAnalysis.modes.guidance.enabled.value = true;
  toolsAnalysis.modes.guidance.status.value = {
    id: 2,
    status: 'complete',
    result: {
      files: [
        {
          path: diagramPath,
          revision: diagramPath,
          analysis: {
            kind: 'guidance',
            overview: 'Review the routes.',
            steps: [
              { side: 'after', line: 2, text: 'Follow the primary route.' },
              { side: 'after', line: 3, text: 'Check the alternate route.' },
            ],
          },
        },
      ],
      skipped: [],
    },
  };
};

export function SelectedFilesViewDemo() {
  return (
    <CatalogExampleStack label="Selected Files" rootAttributes={{ 'data-demo': 'selected-files-view' }}>
      <CatalogExample label="Several File Kinds" viewport={{ height: 'tall' }}>
        <Pane appearance="sunken">
          <SelectedFilesView
            id={mixedId}
            cards={mixedCards}
            text={text}
            discussion={{ threads: cardThreads, active: null, highlightRisk: false }}
          />
        </Pane>
        {resetDemo(mixedId)}
      </CatalogExample>
      <CatalogExample label="Loading Files">
        <Pane appearance="sunken">
          <SelectedFilesView id={loadingId} cards={loadingCards} text={text} />
        </Pane>
      </CatalogExample>
      <CatalogExample label="Files That Could Not Open">
        <Pane appearance="sunken">
          <SelectedFilesView id={errorId} cards={errorCards} text={text} />
        </Pane>
      </CatalogExample>
      <CatalogExample label="A Declaration From Symbol Outline">
        <Pane appearance="sunken">
          <SelectedFilesView id={declaredId} cards={declaredCards} text={text} />
        </Pane>
        {resetDemo(declaredId)}
      </CatalogExample>
      <CatalogExample label="Analysis and Diagram Tools" viewport={{ height: 'tall' }}>
        <Pane appearance="sunken">
          <SelectedFilesView id={toolsId} cards={toolsCards} text={text} analysis={toolsAnalysis} />
        </Pane>
        {resetDemo(toolsId)}
      </CatalogExample>
      <CatalogExample label="A Long File" viewport={{ height: 'medium' }}>
        <Pane appearance="sunken" fill>
          <SelectedFilesView id={longId} cards={longCards} text={text} />
        </Pane>
        {resetDemo(longId)}
      </CatalogExample>
      <CatalogExample label="More Files Below" viewport={{ height: 'medium' }}>
        <Pane appearance="sunken" fill>
          <SelectedFilesView id={manyId} cards={manyCards} text={text} />
        </Pane>
        {resetDemo(manyId)}
      </CatalogExample>
    </CatalogExampleStack>
  );
}

export function wireSelectedFilesViewDemo(root: HTMLElement) {
  const stops = [
    mixedCards.watch(),
    manyCards.watch(),
    wireSelectedFilesView(root, mixedId, mixedCards, text),
    wireSelectedFilesView(root, manyId, manyCards, text),
    wireDemoAction(root, `${mixedId}:reset`, resetMixed),
    wireDemoAction(root, `${manyId}:reset`, resetMany),
    longCards.watch(),
    wireSelectedFilesView(root, longId, longCards, text),
    wireDemoAction(root, `${longId}:reset`, resetLong),
    loadingCards.watch(),
    errorCards.watch(),
    declaredCards.watch(),
    toolsCards.watch(),
    wireSelectedFilesView(root, toolsId, toolsCards, text),
    wireDemoAction(root, `${toolsId}:reset`, resetTools),
    wireSelectedFilesView(root, declaredId, declaredCards, text),
    wireDemoAction(root, `${declaredId}:reset`, resetDeclared),
    wireSelectedFilesView(root, loadingId, loadingCards, text),
    wireSelectedFilesView(root, errorId, errorCards, text),
  ];
  void loadingState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetLoading);
  void declaredState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetDeclared);
  void toolsState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetTools);
  void errorState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetError);
  void longState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetLong);
  void mixedState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetMixed);
  void manyState.open({ kind: 'paths', before: 'before', after: 'after' }).then(resetMany);
  return () => {
    for (const stop of stops) stop();
  };
}
