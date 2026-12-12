import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { createReviewSourceState } from '../src/components/review/review-source.ts';
import { cardTargets, createSelectedFiles, FIRST_CARDS, MORE_CARDS } from '../src/components/review/selected-files.ts';

// GB2-NXF851: several selected files show as cards that load in batches.
const turn = () => setImmediate();
const files = Array.from({ length: 15 }, (_, index) => ({
  path: `f${String(index).padStart(2, '0')}.txt`,
  previous_path: null,
  status: 'modified',
}));

async function fixture(load, loadImage, loadDiagram) {
  const state = createReviewSourceState(undefined, async () => ({
    identity: 'work',
    branch: null,
    comparison: 'Direct comparison',
    files,
  }));
  await state.open({ kind: 'paths', before: '/a', after: '/b' });
  const cards = createSelectedFiles(state, load, loadImage, loadDiagram);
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

test('GB2-8S4R03 card diagram requests are independent, retryable, and discarded on reset', async () => {
  const requests = [];
  const loadDiagram = (selection, revision, abort) =>
    new Promise((resolve, reject) => requests.push({ selection, revision, abort, resolve, reject }));
  const { state, cards, stop } = await fixture(
    async ({ path, index }) => ({ kind: 'text', revision: path, hunks: [], diagram: index < 2 }),
    undefined,
    loadDiagram,
  );
  try {
    select(state, [0, 1, 2]);
    await turn();
    const [first, second, unsupported] = cards.targets();
    await cards.toggleDiagram(unsupported);
    const initial = cards.toggleDiagram(first);
    await cards.toggleDiagram(first);
    const parallel = cards.toggleDiagram(second);
    assert.deepEqual(
      requests.map(({ revision }) => revision),
      [first.file.path, second.file.path],
    );
    assert.equal(cards.diagram(first).kind, 'pending');
    requests[0].reject(new Error('Renderer unavailable'));
    await initial;
    assert.equal(cards.diagram(first).kind, 'unavailable');
    const images = { before: null, after: { url: 'data:image/svg+xml,svg' } };
    requests[1].resolve(images);
    await parallel;
    assert.deepEqual(cards.diagram(second), { kind: 'ready', images, shown: true });
    assert.deepEqual(
      cards.textCards().map(({ path }) => path),
      [first.file.path, unsupported.file.path],
    );
    await cards.toggleDiagram(second);
    assert.equal(cards.diagram(second).shown, false);
    const pending = cards.toggleDiagram(first);
    select(state, [1, 2]);
    assert.equal(requests[2].abort.aborted, true);
    requests[2].resolve(images);
    await pending;
    assert.equal(cards.diagram(first), undefined);
    assert.equal(cards.diagram(second), undefined);
  } finally {
    stop();
  }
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

// GB2-2N5PPJ: each card keeps its own window of rendered rows while its content is kept.
test('GB2-2N5PPJ each card keeps its own row window until its content is dropped', async () => {
  const { state, cards, stop } = await fixture(async () => ({ kind: 'text', revision: 'r', hunks: [hunk(900)] }));
  try {
    select(state, [0, 1]);
    await turn();
    const [zero, one] = cardTargets(state);
    const window = cards.rowWindow(zero);
    assert.equal(cards.rowWindow(zero), window, 'the same card keeps one window');
    assert.notEqual(cards.rowWindow(one), window, 'cards do not share a window');
    assert.equal(window.value, null);
    window.value = { start: 100, end: 200, before: 2800, after: 19600, path: zero.file.path };
    // Another set over the same comparison keeps the card and its place.
    select(state, [0, 2]);
    await turn();
    assert.equal(cards.rowWindow(cardTargets(state)[0]), window);
    // A new comparison starts the card over.
    await state.open({ kind: 'paths', before: '/c', after: '/d' });
    select(state, [0, 2]);
    await turn();
    const fresh = cards.rowWindow(cardTargets(state)[0]);
    assert.notEqual(fresh, window);
    assert.equal(fresh.value, null);
  } finally {
    stop();
  }
});

// GB2-JP199Z: an image card loads both sides, keeps its own view, and releases its images when they are dropped.
const media = { kind: 'media', before: { content_type: 'image/png', size: 4, revision: 'a' }, after: null };
const pictures = () => {
  const revoked = [];
  const original = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  return { revoked, restore: () => (URL.revokeObjectURL = original) };
};

test('GB2-JP199Z an image card shows both sides and releases them with the comparison', async () => {
  const { revoked, restore } = pictures();
  const asked = [];
  const { state, cards, stop } = await fixture(
    async () => media,
    async ({ index }, side, metadata) => {
      asked.push(`${index}:${side}`);
      return metadata === null ? null : { ...metadata, url: `blob:${index}-${side}` };
    },
  );
  try {
    select(state, [0, 1]);
    await turn();
    await turn();
    const [zero, one] = cardTargets(state);
    assert.deepEqual(asked.sort(), ['0:after', '0:before', '1:after', '1:before']);
    assert.deepEqual(cards.content(zero), {
      kind: 'media',
      before: { ...media.before, url: 'blob:0-before' },
      after: null,
    });
    // Each card keeps one view of its own.
    assert.equal(cards.media(zero), cards.media(zero));
    assert.notEqual(cards.media(zero), cards.media(one));
    cards.media(zero).mode.value = 'before';
    // Another set over the same comparison keeps the images.
    select(state, [1, 2]);
    await turn();
    await turn();
    assert.deepEqual(revoked, []);
    // A new comparison drops them, and with them each card's view.
    const view = cards.media(one);
    await state.open({ kind: 'paths', before: '/c', after: '/d' });
    select(state, [3, 4]);
    assert.deepEqual(revoked.sort(), ['blob:0-before', 'blob:1-before', 'blob:2-before']);
    assert.notEqual(cards.media(one), view);
  } finally {
    stop();
    restore();
  }
  await turn();
  assert.equal(cards.contents.value.size, 0, 'stopping releases every card');
});

test('GB2-JP199Z a failed or stale image is released and the card reports it', async () => {
  const { revoked, restore } = pictures();
  const pending = [];
  const made = [];
  const both = { ...media, after: { content_type: 'image/png', size: 4, revision: 'b' } };
  const image = (side) => {
    const url = `blob:${made.length}-${side}`;
    made.push(url);
    return { ...both[side], url };
  };
  const { state, cards, stop } = await fixture(
    async () => both,
    ({ index }, side) => {
      if (index === 0)
        return side === 'after' ? Promise.reject(new Error('No after image.')) : Promise.resolve(image(side));
      return new Promise((resolve) => pending.push(() => resolve(image(side))));
    },
  );
  try {
    select(state, [0, 1]);
    await turn();
    await turn();
    const [zero] = cardTargets(state);
    assert.deepEqual(cards.content(zero), { kind: 'error', message: 'No after image.' });
    // The side that loaded is released with the failure.
    assert.deepEqual(revoked, made);
    // The other card's images arrive after its comparison closed, and are released at once.
    await state.open({ kind: 'paths', before: '/c', after: '/d' });
    for (const finish of pending) finish();
    await turn();
    await turn();
    assert.ok(made.length >= 3);
    assert.deepEqual([...revoked].sort(), [...made].sort(), 'every image is released once');
  } finally {
    stop();
    restore();
  }
});

test('GB2-5WBQE7 reveals just the chosen card and drops an unfinished reveal when selection changes', async () => {
  const loaded = [];
  const pending = [];
  const { state, cards, stop } = await fixture(({ index, path }, abort) => {
    loaded.push(index);
    if (index < FIRST_CARDS) return Promise.resolve({ kind: 'text', revision: path, hunks: [] });
    return new Promise((resolve) => pending.push({ resolve, abort, path }));
  });
  try {
    select(
      state,
      files.map((_, index) => index),
    );
    const last = cards.targets().at(-1);
    const reveal = cards.revealContent(last);
    assert.deepEqual(loaded, [0, 1, 2, 3, 4, 5, 14]);
    assert.deepEqual(
      cards.visibleTargets().map(({ index }) => index),
      [0, 1, 2, 3, 4, 5, 14],
    );
    select(state, [0, 1]);
    assert.equal(pending[0].abort.aborted, true);
    pending[0].resolve({ kind: 'text', revision: pending[0].path, hunks: [] });
    assert.equal(await reveal, undefined);
    assert.deepEqual(
      cards.visibleTargets().map(({ index }) => index),
      [0, 1],
    );
  } finally {
    stop();
  }
});
