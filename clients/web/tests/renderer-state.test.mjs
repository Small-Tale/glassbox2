import assert from 'node:assert/strict';
import test from 'node:test';

import { chosenPath, createRendererState } from '../src/components/settings/renderer-state.ts';

// HS2-Q9TXER: renderer readiness is read on demand and its failures are reported.
const readiness = (state) => ({
  choose: false,
  renderer: {
    state: 'local',
    variable: 'GLASSBOX_CONTENT_RENDERER',
    key: 'renderer',
    source: 'settings',
    path: '/opt/glassbox-render-local',
  },
  formats: [{ id: 'plantuml', name: 'PlantUML', extensions: ['.puml'], state, requirements: [], install: '' }],
});

test('refresh reads readiness, and a second read replaces it', async () => {
  const answers = [readiness('needs_setup'), readiness('ready')];
  const state = createRendererState(() => Promise.resolve(answers.shift()));
  assert.equal(state.readiness.value, null);
  await state.refresh();
  assert.equal(state.readiness.value.formats[0].state, 'needs_setup');
  await state.refresh();
  assert.equal(state.readiness.value.formats[0].state, 'ready');
  assert.equal(state.loading.value, false);
  assert.equal(state.error.value, '');
});

test('a failed read reports the error, keeps what was shown and recovers on the next read', async () => {
  const outcomes = [
    () => Promise.resolve(readiness('ready')),
    () => Promise.reject(new Error('The host is unavailable.')),
    () => Promise.resolve(readiness('needs_setup')),
  ];
  const state = createRendererState(() => outcomes.shift()());
  await state.refresh();
  await state.refresh();
  assert.match(state.error.value, /unavailable/u);
  assert.equal(state.readiness.value.formats[0].state, 'ready', 'the last good report stays');
  assert.equal(state.loading.value, false);
  await state.refresh();
  assert.equal(state.error.value, '');
  assert.equal(state.readiness.value.formats[0].state, 'needs_setup');
});

test('a read already in flight is not started twice', async () => {
  const gate = Promise.withResolvers();
  let reads = 0;
  const state = createRendererState(() => {
    reads += 1;
    return gate.promise;
  });
  const first = state.refresh();
  assert.equal(state.loading.value, true);
  await state.refresh();
  assert.equal(reads, 1);
  gate.resolve(readiness('ready'));
  await first;
  assert.equal(state.loading.value, false);
  assert.equal(state.readiness.value.formats[0].state, 'ready');
});

// GB2-8YY3TM: paths saved in Settings > Plugins.
const withJava = (source, path) => ({
  ...readiness('needs_setup'),
  formats: [
    {
      id: 'plantuml',
      name: 'PlantUML',
      extensions: ['.puml'],
      state: 'needs_setup',
      install: '',
      requirements: [{ label: 'Java', variable: 'GLASSBOX_JAVA_EXECUTABLE', key: 'java', state: 'ok', source, path }],
    },
  ],
});

test('GB2-8YY3TM a field shows only a chosen path; a found path is a placeholder', () => {
  assert.equal(chosenPath({ source: 'settings', path: '/a' }), '/a');
  assert.equal(chosenPath({ source: 'environment', path: '/b' }), '/b');
  assert.equal(chosenPath({ source: 'detected', path: '/c' }), '');
  assert.equal(chosenPath({ source: 'none' }), '');
});

test('GB2-8YY3TM a committed path saves, clears when empty, and reads readiness again', async () => {
  const writes = [];
  let report = withJava('detected', '/usr/bin/java');
  const state = createRendererState(
    () => Promise.resolve(report),
    (key, path) => {
      writes.push([key, path]);
      report = path === null ? withJava('detected', '/usr/bin/java') : withJava('settings', path);
      return Promise.resolve();
    },
  );
  await state.savePath('java', '/opt/java');
  assert.deepEqual(writes, [], 'nothing saves before readiness is read');
  await state.refresh();
  await state.savePath('java', '  ');
  assert.deepEqual(writes, [], 'an empty field over a found path is unchanged');
  await state.savePath('java', ' /opt/java ');
  assert.deepEqual(writes, [['java', '/opt/java']]);
  assert.equal(state.readiness.value.formats[0].requirements[0].source, 'settings');
  await state.savePath('java', '/opt/java');
  assert.equal(writes.length, 1, 'an unchanged path is not saved again');
  await state.savePath('java', '');
  assert.deepEqual(writes.at(-1), ['java', null]);
  assert.equal(state.readiness.value.formats[0].requirements[0].source, 'detected');
  await state.savePath('unknown', '/x');
  assert.equal(writes.length, 2);
  assert.equal(state.saving.value, null);
});

test('GB2-8YY3TM a variable owns its path, and a failed save is reported on that field only', async () => {
  const report = withJava('environment', '/env/java');
  let fail = true;
  const writes = [];
  const state = createRendererState(
    () => Promise.resolve(report),
    (key, path) => {
      writes.push([key, path]);
      return fail ? Promise.reject(new Error('Enter an absolute path.')) : Promise.resolve();
    },
  );
  await state.refresh();
  await state.savePath('java', '/opt/java');
  assert.deepEqual(writes, [], 'a path set by a variable is read-only');
  await state.savePath('renderer', 'relative');
  assert.deepEqual(state.pathErrors.value, { renderer: 'Enter an absolute path.' });
  fail = false;
  await state.savePath('renderer', '/opt/renderer');
  assert.deepEqual(state.pathErrors.value, {});
  assert.equal(state.saving.value, null);
});

// GB2-HY9XHM: the desktop app's file dialog chooses a path.
test('GB2-HY9XHM a chosen path is read back; a cancelled or unavailable dialog changes nothing', async () => {
  const chosen = [];
  let report = { ...withJava('none'), choose: true };
  const answers = [null, '/opt/java', new Error('Choosing a file needs the Glassbox desktop app.')];
  const state = createRendererState(
    () => Promise.resolve(report),
    () => Promise.resolve(),
    (key) => {
      chosen.push(key);
      const answer = answers.shift();
      if (answer instanceof Error) return Promise.reject(answer);
      if (answer !== null) report = { ...withJava('settings', answer), choose: true };
      return Promise.resolve(answer);
    },
  );
  await state.choosePath('java');
  assert.deepEqual(chosen, [], 'nothing opens before readiness is read');
  await state.refresh();
  await state.choosePath('java');
  assert.equal(state.readiness.value.formats[0].requirements[0].source, 'none', 'a cancel keeps the report');
  await state.choosePath('java');
  assert.equal(state.readiness.value.formats[0].requirements[0].path, '/opt/java');
  await state.choosePath('java');
  assert.deepEqual(state.pathErrors.value, { java: 'Choosing a file needs the Glassbox desktop app.' });
  assert.equal(state.saving.value, null);
  assert.deepEqual(chosen, ['java', 'java', 'java']);

  report = { ...withJava('environment', '/env/java'), choose: true };
  await state.refresh();
  await state.choosePath('java');
  report = { ...withJava('none'), choose: false };
  await state.refresh();
  await state.choosePath('java');
  assert.equal(chosen.length, 3, 'a variable-owned path or a host without a dialog opens nothing');
});
