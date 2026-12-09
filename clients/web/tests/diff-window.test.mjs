import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clampWindow,
  covers,
  diffRows,
  ESTIMATED_ROW_HEIGHT,
  INITIAL_ROWS,
  initialWindow,
  pinRows,
  rowOfLine,
  rowTop,
  visibleRows,
  widen,
  windowOf,
} from '../src/components/diff/diff-window.ts';

// GB2-SS93CC: the rows a long diff renders, and the spacer heights standing in for the rest.
const line = (kind, before, after) => ({
  kind,
  before_line: before,
  after_line: after,
  text: `line ${before ?? after}`,
  ends_with_newline: true,
});
const hunk = {
  before_start: 1,
  before_count: 3,
  after_start: 1,
  after_count: 3,
  lines: [line('context', 1, 1), line('removed', 2, null), line('added', null, 2), line('context', 3, 3)],
};
const gap = { index: 0, before_start: 4, after_start: 4, count: 10 };
const blocks = [
  { kind: 'hunk', hunk, header: true },
  { kind: 'expand', gap, hidden: 10 },
  { kind: 'context', lines: [line('context', 14, 14)] },
];
const fixed = (height) => () => height;

test('GB2-SS93CC flattens blocks into one row per range header, expander and line', () => {
  const split = diffRows(blocks, 'split');
  assert.deepEqual(
    split.map((row) => row.kind),
    ['range', 'split', 'split', 'split', 'expand', 'split'],
  );
  assert.equal(split[2].before.before_line, 2, 'a removed and an added line share a split row');
  assert.equal(split[2].after.after_line, 2);
  const inline = diffRows(blocks, 'inline');
  assert.deepEqual(
    inline.map((row) => row.kind),
    ['range', 'inline', 'inline', 'inline', 'inline', 'expand', 'inline'],
  );
  assert.deepEqual(diffRows([{ kind: 'hunk', hunk, header: false }], 'inline').length, 4, 'no header, no range row');
  assert.deepEqual(diffRows([], 'split'), []);
});

test('GB2-SS93CC maps each side of a line to its row', () => {
  const split = diffRows(blocks, 'split');
  assert.equal(rowOfLine(split, 'before', 2), 2);
  assert.equal(rowOfLine(split, 'after', 2), 2);
  assert.equal(rowOfLine(split, 'after', 14), 5);
  assert.equal(rowOfLine(split, 'before', 9), -1, 'a hidden line has no row');
  const inline = diffRows(blocks, 'inline');
  assert.equal(rowOfLine(inline, 'before', 2), 2);
  assert.equal(rowOfLine(inline, 'after', 2), 3);
});

test('GB2-SS93CC spacers sum the heights of the rows outside the window', () => {
  const heights = [10, 20, 30, 40, 50];
  const height = (row) => heights[row];
  assert.deepEqual(windowOf(1, 3, 5, height), { start: 1, end: 3, before: 10, after: 90 });
  assert.deepEqual(windowOf(0, 5, 5, height), { start: 0, end: 5, before: 0, after: 0 });
  assert.equal(rowTop(3, height), 60);
  assert.equal(rowTop(0, height), 0);
});

test('GB2-SS93CC starts with the first rows at the estimated height', () => {
  assert.deepEqual(initialWindow(5_000), {
    start: 0,
    end: INITIAL_ROWS,
    before: 0,
    after: (5_000 - INITIAL_ROWS) * ESTIMATED_ROW_HEIGHT,
  });
  assert.deepEqual(initialWindow(10), { start: 0, end: 10, before: 0, after: 0 });
});

test('GB2-SS93CC keeps a window that fits and restarts one the diff has outgrown', () => {
  const window = windowOf(100, 200, 5_000, fixed(20));
  assert.equal(clampWindow(window, 5_000), window);
  assert.equal(clampWindow(window, 200), window, 'a window ending at the last row still fits');
  assert.deepEqual(clampWindow(window, 150), initialWindow(150), 'a shrunk diff starts over');
  assert.deepEqual(clampWindow({ start: 0, end: 0, before: 0, after: 0 }, 3_000), initialWindow(3_000));
});

test('GB2-SS93CC finds the rows a viewport intersects, with uneven heights', () => {
  assert.deepEqual(visibleRows(0, 100, 1_000, fixed(20)), { start: 0, end: 5 });
  assert.deepEqual(visibleRows(30, 100, 1_000, fixed(20)), { start: 1, end: 7 });
  assert.deepEqual(visibleRows(19_990, 100, 1_000, fixed(20)), { start: 999, end: 1_000 }, 'clamped at the end');
  assert.deepEqual(visibleRows(50_000, 100, 1_000, fixed(20)), { start: 1_000, end: 1_000 }, 'past the end');
  const wrapped = (row) => (row === 1 ? 200 : 20);
  assert.deepEqual(visibleRows(100, 50, 10, wrapped), { start: 1, end: 2 }, 'inside one tall wrapped row');
  assert.deepEqual(visibleRows(0, 0, 10, fixed(20)), { start: 0, end: 0 }, 'an empty viewport');
});

test('GB2-SS93CC widens the visible rows by overscan within the diff', () => {
  assert.deepEqual(widen({ start: 50, end: 60 }, 10, 1_000, fixed(20)), windowOf(40, 70, 1_000, fixed(20)));
  assert.deepEqual(widen({ start: 2, end: 5 }, 10, 8, fixed(20)), windowOf(0, 8, 8, fixed(20)));
});

test('GB2-SS93CC re-renders only when the window no longer covers the viewport', () => {
  const window = { start: 40, end: 70 };
  assert(covers(window, { start: 40, end: 70 }));
  assert(covers(window, { start: 50, end: 55 }));
  assert(!covers(window, { start: 39, end: 50 }));
  assert(!covers(window, { start: 60, end: 71 }));
});

test('GB2-CZRG57 keeps the selected rows with the visible ones, within a cap', () => {
  const visible = { start: 500, end: 540 };
  assert.deepEqual(pinRows(visible, null), visible);
  assert.deepEqual(pinRows(visible, { start: 300, end: 301 }), { start: 300, end: 540 }, 'an anchor above');
  assert.deepEqual(pinRows(visible, { start: 900, end: 901 }), { start: 500, end: 901 }, 'an anchor below');
  assert.deepEqual(pinRows(visible, { start: 510, end: 520 }), visible, 'inside the viewport');
  assert.deepEqual(pinRows(visible, { start: 0, end: 1 }, 100), visible, 'too far above to keep');
  assert.deepEqual(pinRows(visible, { start: 5_000, end: 5_001 }, 100), visible, 'too far below to keep');
  assert.deepEqual(pinRows(visible, { start: 440, end: 441 }, 100), { start: 440, end: 540 }, 'exactly the cap');
});
