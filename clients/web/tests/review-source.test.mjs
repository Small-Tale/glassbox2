import assert from 'node:assert/strict';
import test from 'node:test';

import { createReviewSourceState } from '../src/components/review/review-source.ts';

const source = { kind: 'paths', before: '/before', after: '/after' };
const review = { identity: 'project', branch: null, comparison: 'Direct comparison', files: [] };

test('single-file difftool launches automatically select the changed file', async () => {
  const first = { path: 'a.ts', previous_path: null, status: 'modified' };
  const second = { path: 'b.ts', previous_path: null, status: 'modified' };
  let files = [first];
  const state = createReviewSourceState(review, async () => ({ ...review, files }));
  const difftool = { kind: 'difftool' };
  await state.open(difftool);
  assert.equal(state.selected.value, 0);
  await state.open(source);
  assert.equal(state.selected.value, undefined);
  files = [first, second];
  await state.open(difftool);
  assert.equal(state.selected.value, undefined);
  files = [];
  await state.open(difftool);
  assert.equal(state.selected.value, undefined);
});

test('GB2-EVPW1F opens a range with the first changed file selected and fills the source form', async () => {
  const range = { directory: '/work/repo', before: 'a'.repeat(40), after: 'b'.repeat(40) };
  const files = [
    { path: 'a.ts', previous_path: null, status: 'modified' },
    { path: 'b.ts', previous_path: null, status: 'modified' },
  ];
  let next = files;
  const state = createReviewSourceState(undefined, async (request) => {
    assert.deepEqual(request, {
      kind: 'git',
      directory: range.directory,
      mode: { kind: 'range', before: range.before, after: range.after },
    });
    return { ...review, files: next };
  });
  await state.openRange(range);
  assert.equal(state.selected.value, 0);
  assert.equal(state.gitMode.value, 'range');
  assert.deepEqual(state.fields.value, {
    repository: range.directory,
    'from-revision': range.before,
    'to-revision': range.after,
  });
  next = [];
  await state.openRange(range);
  assert.equal(state.selected.value, undefined);
});

test('GB2-90EZYR opens unstaged changes and selects a file only when one exists', async () => {
  const directory = '/work/repo & notes';
  let files = [{ path: 'root.ts', previous_path: null, status: 'modified' }];
  const state = createReviewSourceState(undefined, async (request) => {
    assert.deepEqual(request, { kind: 'git', directory, mode: { kind: 'unstaged' } });
    return { ...review, files };
  });
  await state.openUnstaged(directory);
  assert.equal(state.gitMode.value, 'unstaged');
  assert.deepEqual(state.fields.value, { repository: directory });
  assert.equal(state.selected.value, 0);
  files = [];
  await state.openUnstaged(directory);
  assert.equal(state.selected.value, undefined);
});

test('a later source request wins and resets selection, filter and collapsed folders', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const loads = [first.promise, second.promise];
  const state = createReviewSourceState(review, () => loads.shift());
  state.selected.value = 0;
  state.filter.value = 'README';
  state.collapsed.value = new Set(['folder:src']);
  const older = state.open(source);
  const newer = state.open(source);
  const result = { ...review, identity: 'newer' };
  second.resolve(result);
  await newer;
  first.resolve(review);
  await older;
  assert.equal(state.review.value, result);
  assert.equal(state.selected.value, undefined);
  assert.equal(state.filter.value, '');
  assert.equal(state.collapsed.value.size, 0);
  assert.equal(state.formOpen.value, false);
  assert.equal(state.pending.value, false);
});

test('GB2-J2XKG7 a failed source opens entry, preserves the active review and allows another attempt', async () => {
  const next = { ...review, identity: 'replacement' };
  const state = createReviewSourceState(review, async (request) => {
    if (request === source) throw new Error('Missing directory');
    return next;
  });
  assert.equal(state.formOpen.value, false);
  state.selected.value = 0;
  await state.open(source);
  assert.equal(state.review.value, review);
  assert.equal(state.selected.value, 0);
  assert.equal(state.error.value, 'Missing directory');
  assert.equal(state.formOpen.value, true);
  await state.open({ ...source });
  assert.equal(state.review.value, next);
  assert.equal(state.error.value, '');
  assert.equal(state.selected.value, undefined);
  assert.equal(state.formOpen.value, false);
});

test('file action status follows the latest action for the current selection', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const actions = [first.promise, second.promise];
  const calls = [];
  const file = { path: 'src/a.ts', previous_path: null, status: 'modified' };
  const loaded = { ...review, files: [file] };
  const state = createReviewSourceState(
    loaded,
    async () => loaded,
    (...args) => {
      calls.push(args);
      return actions.shift();
    },
  );
  await state.open(source);
  state.selected.value = 0;
  const old = state.runFileAction('copy_relative');
  const latest = state.runFileAction('copy_absolute');
  assert.deepEqual(calls, [
    ['copy_relative', source, 0, file.path],
    ['copy_absolute', source, 0, file.path],
  ]);
  second.resolve('Absolute path copied.');
  await latest;
  first.reject(new Error('Clipboard denied.'));
  await old;
  assert.equal(state.fileActionStatus.value, 'Absolute path copied.');
  await state.open({ ...source });
  assert.equal(state.fileActionStatus.value, '');
});

// GB2-CT90CY: with several files selected, path copies cover them all and one-file commands do nothing.
test('GB2-CT90CY file actions on several selected files copy every path', async () => {
  const files = ['a.ts', 'b.ts', 'c.ts'].map((path) => ({ path, previous_path: null, status: 'modified' }));
  const loaded = { ...review, files };
  const single = [];
  const copies = [];
  const state = createReviewSourceState(
    loaded,
    async () => loaded,
    async (...args) => {
      single.push(args);
      return '';
    },
    async (action, from, targets) => {
      copies.push({ action, from, targets });
      return `${targets.length} paths copied.`;
    },
  );
  await state.open(source);
  state.selected.value = 2;
  state.fileSelection.value = { files: [0, 2], anchor: 0, active: 2 };
  await state.runFileAction('copy_relative');
  await state.runFileAction('copy_absolute');
  await state.runFileAction('reveal');
  assert.deepEqual(copies, [
    {
      action: 'copy_relative',
      from: source,
      targets: [
        { index: 0, path: 'a.ts' },
        { index: 2, path: 'c.ts' },
      ],
    },
    {
      action: 'copy_absolute',
      from: source,
      targets: [
        { index: 0, path: 'a.ts' },
        { index: 2, path: 'c.ts' },
      ],
    },
  ]);
  assert.deepEqual(single, [], 'one-file commands are not run for a selection of several');
  // A set made around another file no longer applies: the open file alone is acted on.
  state.selected.value = 1;
  await state.runFileAction('copy_relative');
  assert.deepEqual(single, [['copy_relative', source, 1, 'b.ts']]);
});
