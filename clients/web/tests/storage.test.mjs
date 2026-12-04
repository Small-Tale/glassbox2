import assert from 'node:assert/strict';
import test from 'node:test';

import { createStorageState } from '../src/components/settings/storage-state.ts';

test('cleanup requires a selected scope, supports cancel and refreshes after retry', async () => {
  let bundles = 2;
  let rounds = 0;
  const state = createStorageState(
    () => Promise.resolve({ bytes: bundles * 1000, bundles, projects: [], retention: { kind: 'until_cleared' } }),
    (scope) => {
      assert.deepEqual(scope, { kind: 'project', project: '/one' });
      rounds++;
      if (rounds === 1) return Promise.reject(new Error('Try again.'));
      bundles = 1;
      return Promise.resolve({ removed_bundles: 1, reclaimed_bytes: 1000, active_bundles: 0, problems: [] });
    },
  );
  await state.refresh();
  state.confirm({ kind: 'all' });
  state.confirm(null);
  await state.clear();
  assert.equal(rounds, 0);
  state.confirm({ kind: 'project', project: '/one' });
  await state.clear();
  assert.equal(state.error.value, 'Try again.');
  assert.deepEqual(state.scope.value, { kind: 'project', project: '/one' });
  await state.clear();
  assert.equal(state.usage.value.bundles, 1);
  assert.equal(state.report.value.removed_bundles, 1);
  assert.equal(state.scope.value, null);
});

test('GB2-XKXKJ7 retention rejects invalid limits, requires confirmation and restores the saved policy', async () => {
  let retention = { kind: 'until_cleared' };
  const saved = [];
  const state = createStorageState(
    () => Promise.resolve({ bytes: 0, bundles: 0, projects: [], retention }),
    undefined,
    (policy) => {
      saved.push(policy);
      retention = policy;
      return Promise.resolve({ removed_bundles: 0, reclaimed_bytes: 0, active_bundles: 0, problems: [] });
    },
  );
  await state.refresh();
  assert.equal(state.canApply.value, false);
  state.chooseRetention('count');
  for (const invalid of ['', '0', '-1', '1.5', '1e2', '4294967296']) {
    state.retentionLimit.value = invalid;
    assert.equal(state.canApply.value, false);
    await state.applyPolicy();
    assert.equal(state.confirming.value, false);
  }
  state.retentionLimit.value = '4';
  await state.refresh();
  assert.equal(state.retentionLimit.value, '4');
  await state.applyPolicy();
  assert.equal(state.confirming.value, true);
  assert.deepEqual(saved, []);
  state.confirm(null);
  assert.equal(state.confirming.value, false);
  await state.applyPolicy();
  await state.applyPolicy(true);
  assert.deepEqual(saved, [{ kind: 'count', count: 4 }]);
  assert.deepEqual(state.usage.value.retention, retention);
  assert.equal(state.canApply.value, false);
  state.chooseRetention('days');
  assert.equal(state.retentionLimit.value, '30');
  state.chooseRetention('until_cleared');
  await state.applyPolicy();
  assert.deepEqual(saved[1], { kind: 'until_cleared' });
  assert.equal(state.confirming.value, false);
});
