import assert from 'node:assert/strict';
import test from 'node:test';

import { createPluginRegistryState } from '../src/components/settings/plugin-registry-state.ts';

test('GB2-EP9QE5 local renderer selections stay drafts until submission and preserve other installations', async () => {
  const registrations = {};
  const associations = {};
  const state = createPluginRegistryState({
    read: async () => ({ registrations: { ...registrations }, associations: { ...associations }, choose: true }),
    choose: async () => '/fixtures/tools/drawing-preview',
    register: async (id, renderer) => {
      registrations[id] = renderer;
    },
    associate: async (type, id) => {
      if (id === null) delete associations[type];
      else associations[type] = id;
    },
  });
  await state.refresh();
  state.access();
  state.update('name', 'Drawings');
  await state.choose();
  assert.deepEqual(registrations, {});
  assert.equal(state.draft.value.executable, '/fixtures/tools/drawing-preview');
  await state.submit();
  state.access();
  state.update('name', 'Reports');
  state.update('executable', '/fixtures/reports/renderer');
  await state.submit();
  const [first, second] = Object.keys(registrations);
  assert.equal(registrations[first].name, 'Drawings');
  assert.equal(registrations[second].name, 'Reports');
  state.association();
  state.update('fileType', '.drawing');
  await state.submit();
  assert.equal(associations['.drawing'], first);
  state.association('.drawing');
  state.update('renderer', second);
  await state.submit();
  assert.equal(associations['.drawing'], second);
  state.association('.drawing');
  await state.submit(true);
  assert.deepEqual(associations, {});
});
