import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';

import {
  createDiscussionState,
  savedNoticeMilliseconds,
  sourceLinkParts,
} from '../src/components/discussion/discussion-state.ts';
import { createReviewSourceState } from '../src/components/review/review-source.ts';

test('AI source links preserve indices and render unusable references literally', () => {
  const path = { path: 'src.ts', line: 1, revision: 'revision' };
  const text = 'See [missing](1), [known](2), and [invalid](20).';
  assert.deepEqual(sourceLinkParts(text, [path, null, path]), [
    'See [missing](1), ',
    { label: 'known', index: 2 },
    ', and [invalid](20).',
  ]);
  assert.deepEqual(sourceLinkParts(text, []), [text]);
});
const path = 'src/bundle.ts';
const comparison = {
  identity: 'Fieldnotes',
  branch: null,
  comparison: 'Working tree',
  files: [{ path, previous_path: null, status: 'modified' }],
};
const anchor = { path, side: 'after', revision: 'file-revision', target: { kind: 'line', start: 23, end: 23 } };

function thread(id, markdown) {
  return {
    id,
    anchor,
    revision: 1,
    origin: { kind: 'reviewer', category: 'note' },
    opening: { author: 'Reviewer', markdown, attachments: [] },
    replies: [],
  };
}

test('switching threads waits for an in-flight edit and keeps their content independent', async () => {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const first = thread(1, 'First draft');
  const second = thread(2, 'Second comment');
  const edit = Promise.withResolvers();
  const requests = [];
  const state = createDiscussionState(source, (selection, operation) => {
    requests.push({ selection, operation });
    return operation === undefined ? Promise.resolve([first, second]) : edit.promise;
  });

  try {
    await source.open({ kind: 'paths', before: '/before', after: '/after' });
    source.selected.value = 0;
    await setTimeout(0);
    await state.showThread(1);
    state.edit('Edited draft');
    const save = state.saveEdit();
    const switchThread = state.showThread(2);
    assert.equal(state.threadId.value, 1);
    assert.equal(requests[1].operation.id, 1);
    assert.equal(requests[1].operation.revision, 1);
    edit.resolve([{ ...first, revision: 2, opening: { ...first.opening, markdown: 'Edited draft' } }, second]);
    await save;
    await switchThread;
    assert.equal(state.threadId.value, 2);
    assert.equal(state.text.value, 'Second comment');
    await state.showThread(1);
    assert.equal(state.text.value, 'Edited draft');
    assert.equal(requests.length, 2);
  } finally {
    state.stop();
  }
});

async function openedState(operations) {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const first = thread(1, 'First draft');
  const second = thread(2, 'Second comment');
  const state = createDiscussionState(source, (selection, operation) => {
    if (operation === undefined) return Promise.resolve([first, second]);
    operations.push(operation);
    return Promise.resolve([
      { ...first, revision: first.revision + 1, opening: { ...first.opening, markdown: operation.change.markdown } },
      second,
    ]);
  });
  await source.open({ kind: 'paths', before: '/before', after: '/after' });
  source.selected.value = 0;
  await setTimeout(0);
  await state.showThread(1);
  return { state, source };
}

test('HS2-9RWAAQ rapid edits save once, 350 ms after the last edit, with the latest text', async () => {
  const operations = [];
  const { state } = await openedState(operations);
  try {
    state.edit('a');
    await setTimeout(200);
    state.edit('ab');
    await setTimeout(200);
    assert.equal(operations.length, 0, 'the second edit restarted the quiet window');
    state.edit('abc');
    await setTimeout(450);
    assert.equal(operations.length, 1);
    assert.equal(operations[0].change.markdown, 'abc');
    assert.equal(state.threadId.value, 1);
  } finally {
    state.stop();
  }
});

test('HS2-9RWAAQ an explicit save or a thread switch cancels the pending autosave', async () => {
  const operations = [];
  const { state } = await openedState(operations);
  try {
    state.edit('explicit');
    assert.equal(await state.saveEdit(), true);
    assert.equal(operations.length, 1);
    await setTimeout(450);
    assert.equal(operations.length, 1, 'the pending autosave did not repeat the save');

    state.edit('explicit again');
    await state.showThread(2);
    assert.equal(operations.length, 2);
    await setTimeout(450);
    assert.equal(operations.length, 2, 'switching threads saved once and left nothing pending');

    state.resetEditor();
    state.edit('without a thread');
    await setTimeout(450);
    assert.equal(operations.length, 2, 'an edit with no open thread never autosaves');
  } finally {
    state.stop();
  }
});

// HS2-TGAGQ4: Move Comment keeps the thread and only leaves the form when the host accepts the destination.
async function moveFixture(respond) {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const first = thread(1, 'Check this.');
  const requests = [];
  const state = createDiscussionState(source, (selection, operation) => {
    requests.push(operation);
    return operation === undefined ? Promise.resolve([first]) : respond(operation, first);
  });
  await source.open({ kind: 'paths', before: '/before', after: '/after' });
  source.selected.value = 0;
  await setTimeout(0);
  await state.showThread(1);
  return { state, requests, first };
}

const anchorFor = (side, line) => ({ ...anchor, side, target: { kind: 'line', start: line, end: line } });

test('HS2-TGAGQ4 moving sends the thread revision and the destination, then closes the form', async () => {
  const { state, requests, first } = await moveFixture((operation) =>
    Promise.resolve([{ ...first_(operation), revision: 2 }]),
  );
  function first_(operation) {
    return { ...thread(1, 'Check this.'), anchor: operation.anchor };
  }
  try {
    state.startMove();
    assert.deepEqual(state.moving.value, { side: 'after', line: '23' });
    state.editMove({ side: 'before', line: '9' });
    assert.equal(await state.submitMove(anchorFor), true);
    const sent = requests.at(-1);
    assert.deepEqual(
      { kind: sent.kind, id: sent.id, revision: sent.revision, side: sent.anchor.side, line: sent.anchor.target.start },
      { kind: 'move', id: first.id, revision: 1, side: 'before', line: 9 },
    );
    assert.equal(state.moving.value, null);
    assert.equal(state.activeThread().anchor.target.start, 9);
    assert.equal(state.activeThread().revision, 2);
  } finally {
    state.stop();
  }
});

test('HS2-TGAGQ4 cancel leaves the thread alone and a refused destination keeps the form open', async () => {
  const { state, requests } = await moveFixture(() =>
    Promise.reject(new Error('The selected line has changed. Reopen the file before moving the comment.')),
  );
  try {
    state.startMove();
    state.cancelMove();
    assert.equal(state.moving.value, null);
    assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0);

    state.startMove();
    state.editMove({ line: '400' });
    assert.equal(await state.submitMove(anchorFor), false);
    assert.deepEqual(state.moving.value, { side: 'after', line: '400' }, 'the form stays for another try');
    assert.match(state.error.value, /has changed/u);
    assert.equal(state.activeThread().anchor.target.start, 23);
    assert.equal(state.pending.value, false);
  } finally {
    state.stop();
  }
});

test('HS2-TGAGQ4 a bad line number or a missing file asks nothing of the host', async () => {
  const { state, requests } = await moveFixture(() => Promise.resolve([]));
  try {
    state.startMove();
    for (const line of ['', '0', '-3', '2.5', 'abc']) {
      state.editMove({ line });
      assert.equal(await state.submitMove(anchorFor), false, line);
      assert.match(state.error.value, /line/u);
    }
    state.editMove({ line: '5' });
    assert.equal(await state.submitMove(() => undefined), false);
    assert.match(state.error.value, /file/u);
    assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0);
    state.resetEditor();
    assert.equal(state.moving.value, null, 'closing the thread closes the form');
  } finally {
    state.stop();
  }
});

test('HS2-TGAGQ4 only a line thread can start a move', async () => {
  const region = {
    ...thread(1, 'Region.'),
    anchor: { ...anchor, target: { kind: 'image_region', left: 0, top: 0, width: 1, height: 1 } },
  };
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const state = createDiscussionState(source, () => Promise.resolve([region]));
  try {
    await source.open({ kind: 'paths', before: '/before', after: '/after' });
    source.selected.value = 0;
    await setTimeout(0);
    await state.showThread(1);
    state.startMove();
    assert.equal(state.moving.value, null);
  } finally {
    state.stop();
  }
});

// HS2-RV5BD8: a stale thread asks the host for a new line, and only a confirmed unique match moves it.
async function relocationFixture(
  answer,
  respond = (operation, first) => Promise.resolve([{ ...first, anchor: operation.anchor }]),
) {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const first = thread(1, 'Check this.');
  const requests = [];
  const asked = [];
  const state = createDiscussionState(
    source,
    (selection, operation) => {
      requests.push(operation);
      return operation === undefined ? Promise.resolve([first]) : respond(operation, first);
    },
    (selection, id) => {
      asked.push({ index: selection.index, path: selection.path, id });
      return typeof answer === 'function' ? answer() : Promise.resolve(answer);
    },
  );
  await source.open({ kind: 'paths', before: '/before', after: '/after' });
  source.selected.value = 0;
  await setTimeout(0);
  await state.showThread(1);
  return { state, requests, asked };
}

test('HS2-RV5BD8 a unique match is offered and moving it sends the matched text as a guard', async () => {
  const { state, requests, asked } = await relocationFixture({
    outcome: 'suggestion',
    side: 'after',
    line: 31,
    text: 'const value = 1;',
  });
  try {
    await state.suggestRelocation();
    assert.deepEqual(asked, [{ index: 0, path, id: 1 }]);
    assert.equal(state.relocation.value.line, 31);
    assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0, 'asking changes nothing');
    assert.equal(await state.confirmRelocation(anchorFor), true);
    const sent = requests.at(-1);
    assert.deepEqual(
      { kind: sent.kind, id: sent.id, revision: sent.revision, line: sent.anchor.target.start, if_text: sent.if_text },
      { kind: 'move', id: 1, revision: 1, line: 31, if_text: 'const value = 1;' },
    );
    assert.equal(state.relocation.value, null);
    assert.equal(state.activeThread().anchor.target.start, 31);
  } finally {
    state.stop();
  }
});

test('HS2-RV5BD8 dismissing, or any answer without a suggestion, leaves the thread stale', async () => {
  for (const outcome of ['ambiguous', 'missing', 'hidden', 'unavailable']) {
    const { state, requests } = await relocationFixture({ outcome });
    try {
      await state.suggestRelocation();
      assert.equal(state.relocation.value.outcome, outcome);
      assert.equal(await state.confirmRelocation(anchorFor), false, `${outcome} cannot be confirmed`);
      assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0);
      state.dismissRelocation();
      assert.equal(state.relocation.value, null);
      assert.equal(state.activeThread().anchor.target.start, 23);
    } finally {
      state.stop();
    }
  }
  const { state } = await relocationFixture({ outcome: 'suggestion', side: 'after', line: 5, text: 'x' });
  try {
    await state.suggestRelocation();
    state.dismissRelocation();
    assert.equal(state.relocation.value, null);
    assert.equal(await state.confirmRelocation(anchorFor), false, 'a dismissed suggestion cannot be confirmed');
  } finally {
    state.stop();
  }
});

test('HS2-RV5BD8 a destination that changed again is refused and the thread stays put', async () => {
  const { state } = await relocationFixture(
    { outcome: 'suggestion', side: 'after', line: 31, text: 'const value = 1;' },
    () => Promise.reject(new Error('The suggested line has changed. Ask for a new suggestion.')),
  );
  try {
    await state.suggestRelocation();
    assert.equal(await state.confirmRelocation(anchorFor), false);
    assert.match(state.error.value, /suggested line has changed/u);
    assert.equal(state.relocation.value, null, 'the stale suggestion is dropped');
    assert.equal(state.activeThread().anchor.target.start, 23);
    assert.equal(state.pending.value, false);
  } finally {
    state.stop();
  }
});

test('HS2-RV5BD8 a late answer for another thread or a failed request is not shown', async () => {
  const gate = Promise.withResolvers();
  const { state } = await relocationFixture(() => gate.promise);
  try {
    const asking = state.suggestRelocation();
    assert.equal(state.relocation.value, 'asking');
    state.resetEditor();
    gate.resolve({ outcome: 'suggestion', side: 'after', line: 9, text: 'x' });
    await asking;
    assert.equal(state.relocation.value, null, 'closing the thread discards the answer');
  } finally {
    state.stop();
  }
  const failing = await relocationFixture(() => Promise.reject(new Error('The host is unavailable.')));
  try {
    await failing.state.suggestRelocation();
    assert.equal(failing.state.relocation.value, null);
    assert.match(failing.state.error.value, /unavailable/u);
  } finally {
    failing.state.stop();
  }
});

// HS2-9MZ32M: a saved image region is redrawn through the validated move, on its own side of the image.
const regionAnchor = {
  path,
  side: 'before',
  revision: 'image-1',
  target: { kind: 'image_region', left: 0.1, top: 0.25, width: 0.5, height: 0.125 },
};
const drawn = (side, left = 0.4) => ({
  ...regionAnchor,
  side,
  revision: 'image-2',
  target: { ...regionAnchor.target, left },
});

async function regionFixture(
  respond = (operation) => Promise.resolve([{ ...regionThread(), anchor: operation.anchor }]),
) {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const requests = [];
  const state = createDiscussionState(source, (selection, operation) => {
    requests.push(operation);
    return operation === undefined ? Promise.resolve([regionThread()]) : respond(operation);
  });
  await source.open({ kind: 'paths', before: '/before', after: '/after' });
  source.selected.value = 0;
  await setTimeout(0);
  await state.showThread(1);
  return { state, requests };
}

function regionThread() {
  return { ...thread(1, 'Region.'), anchor: regionAnchor };
}

test('HS2-9MZ32M redrawing seeds the draft from the saved region and saves through a move', async () => {
  const { state, requests } = await regionFixture();
  try {
    assert.deepEqual(state.startRegionEdit(), {
      side: 'before',
      bounds: { left: 10, top: 25, width: 50, height: 12.5 },
    });
    assert.equal(state.regionEdit.value, 1);
    assert.equal(await state.saveRegion(drawn('before')), true);
    const sent = requests.at(-1);
    assert.deepEqual(
      { kind: sent.kind, id: sent.id, revision: sent.revision, left: sent.anchor.target.left, side: sent.anchor.side },
      { kind: 'move', id: 1, revision: 1, left: 0.4, side: 'before' },
    );
    assert.equal(state.regionEdit.value, null);
    assert.equal(state.activeThread().anchor.target.left, 0.4);
  } finally {
    state.stop();
  }
});

test('HS2-9MZ32M cancel and a refused region leave the thread as it was', async () => {
  const { state, requests } = await regionFixture(() =>
    Promise.reject(new Error('The selected image has changed. Reopen the file before moving the comment.')),
  );
  try {
    state.startRegionEdit();
    state.cancelRegionEdit();
    assert.equal(state.regionEdit.value, null);
    assert.equal(await state.saveRegion(drawn('before')), false, 'nothing is being edited');
    assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0);

    state.startRegionEdit();
    assert.equal(await state.saveRegion(drawn('before')), false);
    assert.match(state.error.value, /image has changed/u);
    assert.equal(state.regionEdit.value, 1, 'the edit stays open for another region');
    assert.deepEqual(state.regionSeed().bounds, { left: 10, top: 25, width: 50, height: 12.5 });
    assert.equal(state.activeThread().anchor.target.left, 0.1);
    assert.equal(state.pending.value, false);
  } finally {
    state.stop();
  }
});

test('HS2-9MZ32M a region drawn on the other side is refused without asking the host', async () => {
  const { state, requests } = await regionFixture();
  try {
    state.startRegionEdit();
    assert.equal(await state.saveRegion(drawn('after')), false);
    assert.match(state.error.value, /stays on its side/u);
    assert.equal(requests.filter((operation) => operation?.kind === 'move').length, 0);
    state.resetEditor();
    assert.equal(state.regionEdit.value, null, 'closing the thread ends the edit');
  } finally {
    state.stop();
  }
});

test('HS2-9MZ32M only a region thread can be redrawn', async () => {
  const { state } = await moveFixture(() => Promise.resolve([]));
  try {
    assert.equal(state.startRegionEdit(), null, 'a line thread has no region');
    assert.equal(state.regionEdit.value, null);
    assert.equal(state.regionSeed(), null);
  } finally {
    state.stop();
  }
});

// GB2-1VSZDE: a settled save shows "Saved" for a moment, and nothing else does.
test('GB2-1VSZDE a settled autosave shows Saved briefly, then returns to normal', async () => {
  const operations = [];
  const { state } = await openedState(operations);
  try {
    assert.equal(state.saved.value, false, 'nothing is saved yet');
    state.edit('first');
    await setTimeout(450);
    assert.equal(operations.length, 1);
    assert.equal(state.saved.value, true);
    await setTimeout(savedNoticeMilliseconds + 150);
    assert.equal(state.saved.value, false, 'the notice goes away on its own');

    // A new edit takes the notice back at once, and the next settled save shows it again.
    state.edit('second');
    await setTimeout(450);
    assert.equal(state.saved.value, true);
    state.edit('third');
    assert.equal(state.saved.value, false, 'an unsaved edit is not "Saved"');
    await setTimeout(450);
    assert.equal(operations.length, 3);
    assert.equal(state.saved.value, true);

    // Closing or switching the thread clears it.
    await state.showThread(2);
    assert.equal(state.saved.value, false);
  } finally {
    state.stop();
  }
});

test('GB2-1VSZDE a failed save never shows Saved and an explicit save does', async () => {
  const source = createReviewSourceState(comparison, () => Promise.resolve(comparison));
  const first = thread(1, 'First draft');
  let fail = true;
  const state = createDiscussionState(source, (selection, operation) => {
    if (operation === undefined) return Promise.resolve([first]);
    if (fail) return Promise.reject(new Error('Disk full.'));
    return Promise.resolve([{ ...first, revision: 2 }]);
  });
  try {
    await source.open({ kind: 'paths', before: '/before', after: '/after' });
    source.selected.value = 0;
    await setTimeout(0);
    await state.showThread(1);
    state.edit('lost');
    assert.equal(await state.saveEdit(), false);
    assert.equal(state.saved.value, false);
    assert.equal(state.error.value, 'Disk full.');
    fail = false;
    state.edit('kept');
    assert.equal(await state.saveEdit(), true);
    assert.equal(state.saved.value, true);
  } finally {
    state.stop();
  }
});

test('GB2-N7C83S a card file becomes the discussion target, its threads are cached, and drafts are kept', async () => {
  const files = [
    { path: 'a.ts', previous_path: null, status: 'modified' },
    { path: 'b.ts', previous_path: null, status: 'modified' },
    { path: 'c.ts', previous_path: null, status: 'modified' },
  ];
  const review = { ...comparison, files };
  const source = createReviewSourceState(review, () => Promise.resolve(review));
  const onFile = (id, file) => ({ ...thread(id, `On ${file}`), anchor: { ...anchor, path: file } });
  const saved = { 'a.ts': [onFile(1, 'a.ts')], 'b.ts': [onFile(2, 'b.ts')], 'c.ts': [] };
  const late = Promise.withResolvers();
  let holdC = false;
  const reads = [];
  const state = createDiscussionState(source, async (selection, operation) => {
    if (operation === undefined) reads.push(selection.path);
    if (operation?.kind === 'create') {
      saved[selection.path] = [...saved[selection.path], onFile(9, selection.path)];
      return saved[selection.path];
    }
    if (holdC && selection.path === 'c.ts') await late.promise;
    return saved[selection.path];
  });
  try {
    await source.open({ kind: 'paths', before: '/before', after: '/after' });
    source.selected.value = 0;
    await setTimeout(0);
    assert.equal(state.currentPath(), 'a.ts');
    // Card files load once each; the current file's threads come with its own load.
    await state.loadFiles(['a.ts', 'b.ts']);
    await state.loadFiles(['a.ts', 'b.ts']);
    assert.deepEqual(reads, ['a.ts', 'b.ts']);
    assert.deepEqual([...state.fileThreads.value.keys()].sort(), ['a.ts', 'b.ts']);

    // Targeting another file loads it as the current one; the selection is untouched.
    assert.equal(await state.targetFile('b.ts'), true);
    assert.equal(state.currentPath(), 'b.ts');
    assert.equal(source.selected.value, 0);
    await state.showThread(2);
    assert.equal(state.threadId.value, 2);
    // Opening a thread on another file targets that file first.
    await state.showThread(1, 'a.ts');
    assert.equal(state.currentPath(), 'a.ts');
    assert.equal(state.threadId.value, 1);
    assert.equal(await state.targetFile('a.ts'), true, 'the current file needs no load');

    // A saved comment refreshes that file's cached threads.
    await state.showAdd(anchor);
    state.edit('New note');
    await state.submitComment();
    assert.deepEqual(
      state.fileThreads.value.get('a.ts').map(({ id }) => id),
      [1, 9],
    );

    // An unsaved new comment with text keeps the discussion on its file (GB2-1AFY7W).
    await state.showAdd(anchor);
    state.edit('Unsaved');
    assert.equal(await state.targetFile('b.ts'), false);
    assert.equal(state.currentPath(), 'a.ts');
    assert.equal(state.text.value, 'Unsaved');
    state.resetEditor();

    // A target replaced while it loads answers false for the earlier one.
    holdC = true;
    const toC = state.targetFile('c.ts');
    await setTimeout(0);
    assert.equal(state.currentPath(), 'c.ts', 'c.ts is loading');
    state.target.value = 'b.ts';
    late.resolve();
    assert.equal(await toC, false);
    assert.equal(state.currentPath(), 'b.ts');

    // Clearing the target follows the selection again; a new source forgets the cache.
    state.target.value = null;
    await setTimeout(0);
    assert.equal(state.currentPath(), 'a.ts');
    await source.open({ kind: 'paths', before: '/other-before', after: '/other-after' });
    await setTimeout(0);
    assert.equal(state.target.value, null);
    assert.equal(state.fileThreads.value.has('b.ts'), false);
  } finally {
    state.stop();
  }
});
