import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyTreeSelection,
  contextSelection,
  emptyFileSelection,
  selectedFiles,
  selectionAnchor,
} from '../src/components/review/file-selection.ts';

// GB2-51GSNA: several files selected in the navigator, one active in the comparison.
const change = (selected, anchor, gesture) => ({ selected, anchor, gesture });

test('GB2-51GSNA a plain click replaces the selection and opens the file', () => {
  const result = applyTreeSelection(change(['file:2'], 'file:2', 'replace'), 0);
  assert.deepEqual(result, { kind: 'files', selection: { files: [2], anchor: 2, active: 2 }, chosen: true });
});

test('GB2-51GSNA a toggle adds a file and opens it, or removes one and keeps the active file', () => {
  assert.deepEqual(applyTreeSelection(change(['file:0', 'file:3'], 'file:3', 'toggle'), 0), {
    kind: 'files',
    selection: { files: [0, 3], anchor: 3, active: 3 },
    chosen: true,
  });
  assert.deepEqual(applyTreeSelection(change(['file:0', 'file:3'], 'file:1', 'toggle'), 3), {
    kind: 'files',
    selection: { files: [0, 3], anchor: 1, active: 3 },
    chosen: false,
  });
  // Removing the active file makes the last remaining one active.
  assert.deepEqual(applyTreeSelection(change(['file:0', 'file:3'], 'file:5', 'toggle'), 5), {
    kind: 'files',
    selection: { files: [0, 3], anchor: 5, active: 3 },
    chosen: false,
  });
  // Removing the last file leaves nothing selected.
  assert.deepEqual(applyTreeSelection(change([], 'file:3', 'toggle'), 3), {
    kind: 'files',
    selection: { files: [], anchor: 3, active: undefined },
    chosen: false,
  });
});

test('GB2-51GSNA a range or Select All keeps the active file when it is still selected', () => {
  assert.deepEqual(applyTreeSelection(change(['file:1', 'file:2', 'file:3'], 'file:1', 'extend'), 1), {
    kind: 'files',
    selection: { files: [1, 2, 3], anchor: 1, active: 1 },
    chosen: false,
  });
  assert.deepEqual(applyTreeSelection(change(['file:0', 'file:1', 'folder:src'], 'file:1', 'all'), 1), {
    kind: 'files',
    selection: { files: [0, 1], anchor: 1, active: 1 },
    chosen: false,
  });
  assert.deepEqual(applyTreeSelection(change(['file:4', 'file:5'], 'file:4', 'extend'), 0).selection.active, 4);
});

test('GB2-51GSNA a plain click on a folder toggles it without changing the selection', () => {
  assert.deepEqual(applyTreeSelection(change(['folder:src'], 'folder:src', 'replace'), 2), {
    kind: 'folder',
    id: 'folder:src',
  });
});

test('GB2-51GSNA the tree shows the set only while its active file is the open one', () => {
  const set = { files: [1, 2, 3], anchor: 1, active: 2 };
  assert.deepEqual(selectedFiles(set, 2), [1, 2, 3]);
  assert.equal(selectionAnchor(set, 2), 1);
  // History or Next File opened another file: the set no longer applies.
  assert.deepEqual(selectedFiles(set, 5), [5]);
  assert.equal(selectionAnchor(set, 5), 5);
  assert.deepEqual(selectedFiles(set, undefined), []);
  assert.deepEqual(selectedFiles(emptyFileSelection, 0), [0]);
  assert.equal(selectionAnchor(emptyFileSelection, 0), 0);
});

test('GB2-51GSNA a context menu keeps the group it opens in, or selects just its row', () => {
  const set = { files: [1, 2, 3], anchor: 1, active: 2 };
  assert.deepEqual(contextSelection(set, 2, 3), { files: [1, 2, 3], anchor: 1, active: 3 });
  assert.deepEqual(contextSelection(set, 2, 7), { files: [7], anchor: 7, active: 7 });
  assert.deepEqual(contextSelection(emptyFileSelection, 0, 0), { files: [0], anchor: 0, active: 0 });
});
