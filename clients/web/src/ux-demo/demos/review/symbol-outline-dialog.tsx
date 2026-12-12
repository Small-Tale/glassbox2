import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';
import { signal } from 'kerfjs';

import type { Definition } from '../../../components/review/definition-navigation.js';
import {
  createSymbolOutline,
  type OutlineResult,
  type OutlineSide,
} from '../../../components/review/symbol-outline.js';
import { SymbolOutlineDialog, wireSymbolOutline } from '../../../components/review/symbol-outline-dialog.js';

const symbols = [
  { name: 'ReviewTarget', kind: 'interface', line: 3, depth: 0 },
  { name: 'ReviewSession', kind: 'class', line: 8, depth: 0 },
  { name: 'open', kind: 'method', line: 11, depth: 1 },
  { name: 'close', kind: 'method', line: 19, depth: 1 },
  { name: 'createSession', kind: 'function', line: 27, depth: 0 },
];
const text = Array.from({ length: 30 }, (_, index) => `// line ${index + 1}`).join('\n');
const file = (side: OutlineSide) => ({
  path: 'src/session.ts',
  side,
  revision: `sha-${side}`,
  diff_revision: 'diff',
  index: 0,
  text,
});
const found = (side: OutlineSide, shift = 0): OutlineResult => ({
  status: 'found',
  file: file(side),
  symbols: symbols.map((symbol) => ({ ...symbol, line: symbol.line + shift })),
  truncated: false,
});

type Fixture = {
  id: string;
  label: string;
  status: string;
  path: string;
  outline: (side: OutlineSide, path: string) => OutlineResult | Promise<OutlineResult>;
  /** GB2-T8EFA6: the files shown as cards, for one outline grouped by file. */
  cards?: { path: string; status: string }[];
};
const fixtures: Fixture[] = [
  // The declarations sit two lines lower After, as they would once a header was added.
  {
    id: 'demo-outline-both',
    label: 'Both Sides',
    status: 'modified',
    path: 'src/session.ts',
    outline: (side) => found(side, side === 'after' ? 2 : 0),
  },
  {
    id: 'demo-outline-added',
    label: 'Added File',
    status: 'added',
    path: 'src/session.ts',
    outline: (side) => found(side),
  },
  // A modified and an added file group their declarations; the Markdown card has none to list.
  {
    id: 'demo-outline-cards',
    label: 'Across Cards',
    status: 'modified',
    path: 'src/session.ts',
    outline: (side, path) =>
      path === 'src/store.ts'
        ? {
            status: 'found',
            file: { ...file(side), path, index: 1 },
            symbols: [
              { name: 'ReviewStore', kind: 'class', line: 4, depth: 0 },
              { name: 'save', kind: 'method', line: 9, depth: 1 },
            ],
            truncated: false,
          }
        : found(side, side === 'after' ? 2 : 0),
    cards: [
      { path: 'src/session.ts', status: 'modified' },
      { path: 'src/store.ts', status: 'added' },
      { path: 'docs/notes.md', status: 'modified' },
    ],
  },
  {
    id: 'demo-outline-unsupported',
    label: 'Unsupported Language',
    status: 'modified',
    path: 'docs/notes.md',
    outline: () => ({ status: 'unsupported' }),
  },
  {
    id: 'demo-outline-empty',
    label: 'No Declarations',
    status: 'modified',
    path: 'src/empty.ts',
    outline: (side) => ({ status: 'found', file: file(side), symbols: [], truncated: false }),
  },
  {
    id: 'demo-outline-loading',
    label: 'Reading the Outline',
    status: 'modified',
    path: 'src/session.ts',
    outline: () => new Promise<OutlineResult>(() => undefined),
  },
  {
    id: 'demo-outline-failed',
    label: 'Outline Read Error',
    status: 'modified',
    path: 'src/session.ts',
    outline: () => Promise.reject(new Error('The selected revision could not be read.')),
  },
  {
    id: 'demo-outline-overflow',
    label: 'Long Declaration Name',
    status: 'modified',
    path: 'src/session.ts',
    outline: (side) => ({
      status: 'found',
      file: file(side),
      symbols: [
        ...symbols,
        {
          name: 'resolveRepositoryReviewNavigationForCompatibilityVerificationAcrossReleaseCandidates',
          kind: 'function',
          line: 29,
          depth: 0,
        },
      ],
      truncated: false,
    }),
  },
];
const revealed = signal('Nothing revealed yet.');
const states = fixtures.map((fixture) => ({
  ...fixture,
  state: createSymbolOutline(
    (selection, side) => Promise.resolve(fixture.outline(side, selection.path)),
    (_source, files) => Promise.all(files.map(({ path, side }) => Promise.resolve(fixture.outline(side, path)))),
  ),
}));

export function SymbolOutlineDialogDemo() {
  return (
    <CatalogExampleStack label="Symbol Outline" rootAttributes={{ 'data-demo': 'symbol-outline-dialog' }}>
      {states.map(({ id, label, state, path, status }) => (
        <CatalogExample label={label} viewport={{ width: 'full' }}>
          <SymbolOutlineDialog id={id} state={state} path={path} status={status} embedded />
        </CatalogExample>
      ))}
      <Text role="status" tone="quiet" rootAttributes={{ 'data-demo-revealed': '' }}>
        {revealed.value}
      </Text>
    </CatalogExampleStack>
  );
}

export function wireSymbolOutlineDemo(root: HTMLElement) {
  const source = { kind: 'git' as const, directory: '.', mode: { kind: 'working_tree' as const } };
  const stops = states.map(({ id, state, path, status, cards }) => {
    const selection = { source, index: 0, path, revision: 'diff', status };
    const shown = cards?.map((card, index) => ({ ...card, source, index, revision: 'diff' }));
    if (shown === undefined) {
      void state.load(selection, 'after');
    } else {
      state.scope.value = 'cards';
      void state.loadCards(shown, 'after');
    }
    return wireSymbolOutline(
      root,
      id,
      state,
      () => selection,
      (destination: Definition) => {
        revealed.value = `Revealed ${destination.path} on the ${destination.side} side at line ${destination.line}.`;
        return Promise.resolve();
      },
      shown === undefined
        ? undefined
        : {
            selected: () => shown,
            resolve: ({ file, symbol }) =>
              Promise.resolve({ ...file, line: symbol.line, diff_revision: 'diff', text: '' }),
            show: (destination) => {
              revealed.value = `Showed ${destination.path} in its card on the ${destination.side} side at line ${destination.line}.`;
            },
          },
    );
  });
  return () => {
    for (const stop of stops) stop();
    for (const { state } of states) state.reset();
    revealed.value = 'Nothing revealed yet.';
  };
}
