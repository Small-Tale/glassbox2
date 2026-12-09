import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { createReviewSourceState } from '../src/components/review/review-source.ts';
import {
  cardHunks,
  cardTargets,
  createSelectedFiles,
  FIRST_CARDS,
  MORE_CARDS,
} from '../src/components/review/selected-files.ts';

// GB2-NXF851: several selected files show as cards that load in batches.
const turn = () => setImmediate();
const files = Array.from({ length: 15 }, (_, index) => ({
  path: `f${String(index).padStart(2, '0')}.txt`,
  previous_path: null,
  status: 'modified',
}));

async function fixture(load) {
  const state = createReviewSourceState(undefined, async () => ({
    identity: 'work',
    branch: null,
    comparison: 'Direct comparison',
    files,
  }));
  await state.open({ kind: 'paths', before: '/a', after: '/b' });
  const cards = createSelectedFiles(state, load);
  const stop = cards.watch();
  return { state, cards, stop };
}

const select = (state, indexes, active = indexes[0]) => {
  state.selected.value = active;
  state.fileSelection.value = { files: indexes, anchor: indexes[0], active };
};

const line = (kind, n) => ({
  kind,
  before_line: kind === 'added' ? null : n,
  after_line: kind === 'removed' ? null : n,
  text: `line ${n}`,
  ends_with_newline: true,
});
const hunk = (count, kind = 'added') => ({
  before_start: 1,
  before_count: kind === 'added' ? 0 : count,
  after_start: 1,
  after_count: kind === 'removed' ? 0 : count,
  lines: Array.from({ length: count }, (_, n) => line(kind, n + 1)),
});

test('GB2-NXF851 cards cover several selected files and none for one', async () => {
  const { state, stop } = await fixture(async () => ({ kind: 'binary' }));
  try {
    select(state, [0]);
    assert.deepEqual(cardTargets(state), []);
    select(state, [3, 1]);
    assert.deepEqual(
      cardTargets(state).map(({ index }) => index),
      [3, 1],
      'the set order is the list order',
    );
    // A set made around another file no longer applies.
    state.selected.value = 7;
    assert.deepEqual(cardTargets(state), []);
  } finally {
    stop();
  }
});

test('GB2-NXF851 only rendered cards load, and more cards load in batches', async () => {
  const loads = [];
  const { state, cards, stop } = await fixture(async ({ index, path }) => {
    loads.push(index);
    return { kind: 'text', revision: path, hunks: [] };
  });
  try {
    select(
      state,
      files.map((_, index) => index),
    );
    assert.equal(cards.shown.value, FIRST_CARDS);
    assert.deepEqual(loads, [0, 1, 2, 3, 4, 5]);
    const [first] = cardTargets(state);
    assert.equal(cards.content(first).kind, 'loading');
    await turn();
    assert.equal(cards.content(first).kind, 'text');
    cards.more();
    assert.equal(cards.shown.value, FIRST_CARDS + MORE_CARDS);
    assert.equal(loads.length, FIRST_CARDS + MORE_CARDS);
    cards.more();
    assert.equal(cards.shown.value, files.length, 'the last batch stops at the end');
    const count = loads.length;
    cards.more();
    assert.equal(loads.length, count, 'nothing more to load');
  } finally {
    stop();
  }
});

test('GB2-NXF851 a new set starts over, keeps loaded content, and drops stale results', async () => {
  const pending = new Map();
  const loads = [];
  const { state, cards, stop } = await fixture(
    ({ index }) =>
      new Promise((resolve, reject) => {
        loads.push(index);
        pending.set(index, { resolve, reject });
      }),
  );
  try {
    select(state, [0, 1]);
    pending.get(0).resolve({ kind: 'binary' });
    await turn();
    select(state, [0, 2]);
    assert.deepEqual(loads, [0, 1, 2], 'card 0 was loaded already');
    // The stopped load of card 1 settles late and is ignored.
    pending.get(1).resolve({ kind: 'binary' });
    pending.get(2).reject(new Error('The file is gone.'));
    await turn();
    const [zero, two] = cardTargets(state);
    assert.equal(cards.content(zero).kind, 'binary');
    assert.deepEqual(cards.content(two), { kind: 'error', message: 'The file is gone.' });
    assert.equal(cards.contents.value.has('1:f01.txt'), false);
    // Back to one file, then several again: the first batch shows once more.
    cards.more();
    select(state, [4]);
    assert.equal(cards.shown.value, FIRST_CARDS);
    select(state, [4, 5]);
    assert.deepEqual(loads.slice(-2), [4, 5]);
  } finally {
    stop();
  }
});

test('GB2-NXF851 a long diff shows whole hunks up to the card limit', () => {
  const small = [hunk(10), hunk(20)];
  assert.deepEqual(cardHunks(small, 100), { hunks: small, truncated: false });
  const result = cardHunks([hunk(10), hunk(200), hunk(5)], 100);
  assert.equal(result.truncated, true);
  assert.equal(result.hunks.length, 1);
  const first = cardHunks([hunk(300, 'removed')], 100);
  assert.equal(first.truncated, true);
  assert.equal(first.hunks[0].lines.length, 99);
  assert.equal(first.hunks[0].before_count, 99);
  assert.equal(first.hunks[0].after_count, 0);
  assert.deepEqual(cardHunks([], 100), { hunks: [], truncated: false });
});
