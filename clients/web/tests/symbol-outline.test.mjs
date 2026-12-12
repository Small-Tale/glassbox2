import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createSymbolOutline,
  groupedSymbol,
  outlineGroups,
  outlineSide,
  outlineSides,
  outlineTree,
} from '../src/components/review/symbol-outline.ts';

// HS2-E3YMJ5: the outline tree, the sides a file has, and the loading sequence.
const symbols = [
  { name: 'View', kind: 'class', line: 1, depth: 0 },
  { name: 'render', kind: 'method', line: 2, depth: 1 },
  { name: 'make', kind: 'method', line: 3, depth: 1 },
  { name: 'build', kind: 'function', line: 5, depth: 0 },
];
const names = (nodes) => nodes.map((node) => [node.symbol.name, names(node.children)]);

test('the tree nests declarations by depth and ignores deeper orphans', () => {
  assert.deepEqual(names(outlineTree(symbols, '')), [
    [
      'View',
      [
        ['render', []],
        ['make', []],
      ],
    ],
    ['build', []],
  ]);
  assert.deepEqual(
    outlineTree(symbols, '').map((node) => node.id),
    ['symbol:0', 'symbol:3'],
  );
  assert.deepEqual(names(outlineTree([{ name: 'deep', kind: 'method', line: 1, depth: 2 }], '')), [['deep', []]]);
  assert.deepEqual(outlineTree([], ''), []);
});

test('filtering keeps matching declarations with their ancestors, and a matching container keeps its members', () => {
  assert.deepEqual(names(outlineTree(symbols, 'REN')), [['View', [['render', []]]]]);
  assert.deepEqual(names(outlineTree(symbols, 'view')), [
    [
      'View',
      [
        ['render', []],
        ['make', []],
      ],
    ],
  ]);
  assert.deepEqual(outlineTree(symbols, 'zzz'), []);
  assert.equal(outlineTree(symbols, '  ').length, 2);
});

test('added and deleted files have one side', () => {
  assert.deepEqual(outlineSides('added'), ['after']);
  assert.deepEqual(outlineSides('deleted'), ['before']);
  assert.deepEqual(outlineSides('modified'), ['before', 'after']);
  assert.deepEqual(outlineSides('renamed'), ['before', 'after']);
});

const selection = (revision = 'r1', index = 0) => ({
  source: { kind: 'git', directory: '/repo', mode: { kind: 'working_tree' } },
  index,
  path: 'a.ts',
  revision,
});
const found = (line = 2) => ({
  status: 'found',
  file: { path: 'a.ts', side: 'after', revision: 'sha', diff_revision: 'r1', index: 0, text: 'x\nfn a() {}\n' },
  symbols: [{ name: 'a', kind: 'function', line, depth: 0 }],
  truncated: false,
});

test('loading serves repeats from memory, reloads on a new revision or side, and drops stale answers', async () => {
  const calls = [];
  const pending = [];
  const outline = createSymbolOutline((chosen, side) => {
    calls.push([chosen.revision, side]);
    return new Promise((resolve) => pending.push(resolve));
  });
  const first = outline.load(selection(), 'after');
  assert.equal(outline.loading.value, true);
  pending[0](found());
  await first;
  assert.equal(outline.loading.value, false);
  assert.equal(outline.result.value.status, 'found');
  await outline.load(selection(), 'after');
  assert.equal(calls.length, 1, 'the same selection is not requested again');

  const stale = outline.load(selection('r1'), 'before');
  const fresh = outline.load(selection('r2'), 'before');
  pending[2](found(9));
  await fresh;
  pending[1](found(1));
  await stale;
  assert.equal(outline.result.value.symbols[0].line, 9, 'the older answer does not replace the newer one');
  assert.equal(outline.loading.value, false);
  assert.deepEqual(
    calls.map(([revision]) => revision),
    ['r1', 'r1', 'r2'],
  );
});

test('a failed request reports the error and a later load recovers', async () => {
  let fail = true;
  const outline = createSymbolOutline(() =>
    fail ? Promise.reject(new Error('The selected diff has changed.')) : Promise.resolve(found()),
  );
  await outline.load(selection(), 'after');
  assert.equal(outline.error.value, 'The selected diff has changed.');
  assert.equal(outline.result.value, null);
  assert.equal(outline.loading.value, false);
  fail = false;
  await outline.load(selection(), 'after');
  assert.equal(outline.error.value, '');
  assert.equal(outline.result.value.status, 'found');
});

test('the destination is the displayed file at the declaration line, and reset clears everything', async () => {
  const outline = createSymbolOutline(() => Promise.resolve(found(2)));
  assert.equal(outline.destination({ name: 'a', kind: 'function', line: 2, depth: 0 }), undefined);
  await outline.load(selection(), 'after');
  assert.deepEqual(outline.destination({ name: 'a', kind: 'function', line: 2, depth: 0 }), {
    path: 'a.ts',
    side: 'after',
    revision: 'sha',
    diff_revision: 'r1',
    index: 0,
    text: 'x\nfn a() {}\n',
    line: 2,
  });
  outline.side.value = 'before';
  outline.filter.value = 'x';
  outline.collapsed.value = new Set(['symbol:0']);
  outline.reset();
  assert.equal(outline.result.value, null);
  assert.equal(outline.side.value, 'after');
  assert.equal(outline.filter.value, '');
  assert.equal(outline.collapsed.value.size, 0);
  await outline.load(selection(), 'after');
  assert.equal(outline.result.value.status, 'found', 'reset forgets what was loaded');
});

// GB2-T8EFA6: one outline grouped by the files shown as cards.
const source = { kind: 'git', directory: '.', mode: { kind: 'working_tree' } };
const card = (index, path, status = 'modified') => ({ source, index, path, revision: `rev-${index}`, status });
const outlineFile = (selection, side) => ({
  path: selection.path,
  side,
  revision: `sha-${side}`,
  diff_revision: selection.revision,
  index: selection.index,
  text: '',
});

test('GB2-T8EFA6 an added or deleted file keeps its only side whatever side is chosen', () => {
  assert.equal(outlineSide('modified', 'before'), 'before');
  assert.equal(outlineSide('added', 'before'), 'after');
  assert.equal(outlineSide('deleted', 'after'), 'before');
});

test('GB2-T8EFA6 groups keep files with declarations, filter across files and name rows by group', () => {
  const groups = [
    { file: { path: 'a.ts' }, symbols, truncated: false },
    { file: { path: 'b.ts' }, symbols: [{ name: 'renderAll', kind: 'function', line: 4, depth: 0 }], truncated: false },
  ];
  const all = outlineGroups(groups, '');
  assert.deepEqual(
    all.map(({ id, nodes }) => [id, nodes.map((node) => node.id)]),
    [
      ['outline-file:0', ['symbol:0:0', 'symbol:0:3']],
      ['outline-file:1', ['symbol:1:0']],
    ],
  );
  assert.deepEqual(
    outlineGroups(groups, 'RENDER').map(({ id, nodes }) => [id, names(nodes)]),
    [
      ['outline-file:0', [['View', [['render', []]]]]],
      ['outline-file:1', [['renderAll', []]]],
    ],
  );
  assert.deepEqual(
    outlineGroups(groups, 'build').map(({ id }) => id),
    ['outline-file:0'],
    'a file with no match leaves the outline',
  );
  assert.deepEqual(outlineGroups(groups, 'nothing'), []);
  assert.equal(groupedSymbol(groups, 'symbol:1:0')?.symbol.name, 'renderAll');
  assert.equal(groupedSymbol(groups, 'symbol:0:2')?.group.file.path, 'a.ts');
  for (const id of ['symbol:2:0', 'symbol:0:9', 'symbol:0', 'outline-file:0', 'symbol:x:1']) {
    assert.equal(groupedSymbol(groups, id), undefined, id);
  }
});

test('GB2-T8EFA6 loading cards skips files without definitions and groups only files with declarations', async () => {
  const asked = [];
  const outline = createSymbolOutline(undefined, async (_source, files) =>
    files.map((selection) => {
      const { side } = selection;
      asked.push([selection.path, side]);
      if (selection.path === 'empty.ts')
        return { status: 'found', file: outlineFile(selection, side), symbols: [], truncated: false };
      if (selection.path === 'gone.py') return { status: 'unavailable' };
      return { status: 'found', file: outlineFile(selection, side), symbols, truncated: selection.path === 'b.rs' };
    }),
  );
  const cards = [
    card(0, 'a.ts'),
    card(1, 'notes.md'),
    card(2, 'b.rs', 'added'),
    card(3, 'empty.ts'),
    card(4, 'gone.py'),
  ];
  await outline.loadCards(cards, 'before');
  assert.deepEqual(asked, [
    ['a.ts', 'before'],
    ['b.rs', 'after'],
    ['empty.ts', 'before'],
    ['gone.py', 'before'],
  ]);
  assert.deepEqual(
    outline.groups.value.map(({ file, truncated }) => [file.path, file.side, truncated]),
    [
      ['a.ts', 'before', false],
      ['b.rs', 'after', true],
    ],
  );
  assert.equal(outline.loading.value, false);
  await outline.loadCards(cards, 'before');
  assert.equal(asked.length, 4, 'the same cards and side are served from memory');
  await outline.loadCards(cards, 'after');
  assert.equal(asked.length, 8, 'another side asks again');
  assert.equal(outline.groups.value[1].file.path, 'b.rs');
  assert.equal(outline.groups.value[1].symbols[1].line, 2);
});

test('GB2-T8EFA6 a stale card load is dropped, a failure is reported, and reset returns to one file', async () => {
  const pending = [];
  const outline = createSymbolOutline(
    undefined,
    (_source, [selection], signal) =>
      new Promise((resolve, reject) => {
        pending.push({ selection, signal, resolve, reject });
      }),
  );
  outline.scope.value = 'cards';
  const first = outline.loadCards([card(0, 'a.ts')], 'after');
  const second = outline.loadCards([card(0, 'a.ts')], 'before');
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve([
    { status: 'found', file: outlineFile(pending[1].selection, 'before'), symbols, truncated: false },
  ]);
  pending[0].resolve([
    {
      status: 'found',
      file: outlineFile(pending[0].selection, 'after'),
      symbols: [],
      truncated: false,
    },
  ]);
  await Promise.all([first, second]);
  assert.equal(outline.groups.value[0].file.side, 'before', 'the earlier answer arrived late and is dropped');
  const failed = outline.loadCards([card(1, 'c.ts')], 'after');
  pending[2].reject(new Error('The selected revision could not be read.'));
  await failed;
  assert.equal(outline.error.value, 'The selected revision could not be read.');
  assert.equal(outline.loading.value, false);
  outline.reset();
  assert.equal(outline.scope.value, 'file');
  assert.equal(outline.groups.value, null);
  assert.equal(outline.error.value, '');
});

test('GB2-T8EFA6 a card with no supported files has an empty outline without asking', async () => {
  let asked = 0;
  const outline = createSymbolOutline(undefined, async () => {
    asked++;
    return [];
  });
  await outline.loadCards([card(0, 'notes.md'), card(1, 'data.json')], 'after');
  assert.equal(asked, 0);
  assert.deepEqual(outline.groups.value, []);
});

test('GB2-5WBQE7 chunks every outlined file and includes a renamed source on its supported side', async () => {
  const batches = [];
  const outlined = createSymbolOutline(undefined, async (_source, files) => {
    batches.push(files);
    return files.map((file) => ({ status: 'found', file: outlineFile(file, file.side), symbols, truncated: false }));
  });
  const cards = Array.from({ length: 130 }, (_, index) => card(index, `file-${index}.ts`));
  cards[129] = { ...card(129, 'renamed.txt', 'renamed'), previousPath: 'old.ts' };
  await outlined.loadCards(cards, 'before');
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [128, 2],
  );
  assert.deepEqual(batches[1][1], { index: 129, path: 'renamed.txt', side: 'before' });
  assert.equal(outlined.groups.value.length, 130);
});
