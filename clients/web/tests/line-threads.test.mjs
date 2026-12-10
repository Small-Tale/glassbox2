import assert from 'node:assert/strict';
import test from 'node:test';

import { rowThreads, threadsByLine } from '../src/components/discussion/line-threads.ts';

const thread = (id, side, target) => ({ id, anchor: { path: 'a.ts', side, revision: 'r', target } });
const line = (start) => ({ kind: 'line', start, end: start });

test('GB2-N7C83S line threads are keyed by side and line, and a row shows before then after', () => {
  const threads = [
    thread(1, 'after', line(3)),
    thread(2, 'before', line(3)),
    thread(3, 'after', line(3)),
    thread(4, 'after', { kind: 'image_region', left: 0, top: 0, width: 1, height: 1 }),
  ];
  const lines = threadsByLine(threads);
  assert.deepEqual([...lines.keys()], ['after:3', 'before:3']);
  assert.deepEqual(
    rowThreads(lines, 3, 3).map(({ id }) => id),
    [2, 1, 3],
  );
  assert.deepEqual(
    rowThreads(lines, null, 3).map(({ id }) => id),
    [1, 3],
  );
  assert.deepEqual(
    rowThreads(lines, 3, undefined).map(({ id }) => id),
    [2],
  );
  assert.deepEqual(rowThreads(threadsByLine([]), 1, 1), []);
});
