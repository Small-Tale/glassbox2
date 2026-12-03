import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { archivePath, compareArchives, recordArchive } from '../demo-capture/archive.mjs';
import { writeSceneCapture } from '../demo-capture/capture-output.mjs';
import { comparisonScenes } from '../demo-capture/comparison-scenes.mjs';
import { suiteScenes } from '../demo-capture/scene.mjs';

const source = { commit: 'a'.repeat(40), dirty: false };
const archive = (root, version, artifacts) =>
  recordArchive(root, version, source, async (folder) => {
    for (const [name, bytes] of Object.entries(artifacts)) await writeFile(join(folder, name), bytes);
    return ['fixture'];
  });

test('HS2-5TFS63 compares version archives and detects changed, added and removed files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'glassbox-archives-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await archive(root, 'v2.0.0-alpha.1', { 'before.png': 'a', 'shared.svg': 'b' }), true);
  assert.equal(await archive(root, 'v2.0.0-alpha.2', { 'after.png': 'a', 'shared.svg': 'c' }), true);
  const version = 'v2.0.0-alpha.1';
  const candidate = 'v2.0.0-alpha.2';
  const compare = (current) => compareArchives(root, version, current);
  assert.deepEqual(await compare(candidate), {
    baseline: { version, source, selection: ['fixture'] },
    current: { version: candidate, source, selection: ['fixture'] },
    added: ['after.png'],
    removed: ['before.png'],
    changed: ['shared.svg'],
  });
  const equal = await compare(version);
  assert.deepEqual([equal.added, equal.removed, equal.changed], [[], [], []]);
  await assert.rejects(() => compare('missing'), /is missing/u);
  const manifestFile = join(root, candidate, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  await writeFile(manifestFile, JSON.stringify({ ...manifest, platform: 'different-platform' }));
  await assert.rejects(() => compare(candidate), /same platform/u);
  await writeFile(join(root, candidate, 'shared.svg'), 'changed after recording');
  await assert.rejects(() => compare(candidate), /differs from its manifest/u);
});

test('HS2-5TFS63 preserves an existing archive and discards a failed repeat', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'glassbox-archives-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const version of ['', '.', '..', '../outside', 'v2/more', 'v2\\more', 'x'.repeat(81)]) {
    assert.throws(() => archivePath(root, version), /version label/u);
  }
  await archive(root, 'version-one', { 'one.png': 'original' });
  await assert.rejects(() => archive(root, 'version-one', { 'one.png': 'replacement' }), /already exists/u);
  assert.equal(await readFile(join(root, 'version-one', 'one.png'), 'utf8'), 'original');
  const result = await recordArchive(root, 'inconsistent', source, async (folder) => {
    await writeFile(join(folder, 'partial.png'), 'partial');
    return null;
  });
  assert.equal(result, false);
  assert.deepEqual(await readdir(root), ['version-one']);
});

test('GB2-CT3WNN retains the different bytes outside a rejected version archive', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'glassbox-repeat-output-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const failureRoot = join(root, 'diagnostics');
  const scene = { id: 'fixture', kind: 'still' };
  const first = { 'fixture.png': Buffer.from([0, 10, 255]), 'stable.svg': Buffer.from('<svg/>') };
  const second = {
    'fixture.png': Buffer.from([0, 13, 255]),
    'stable.svg': first['stable.svg'],
    'new.svg': Buffer.from('<svg/>'),
  };
  await recordArchive(root, 'matching', source, async (out) => {
    assert.deepEqual(await writeSceneCapture({ out, failureRoot, scene, runs: [first, first] }), { count: 2 });
    return [scene.id];
  });
  assert.deepEqual(await readdir(root), ['matching']);
  assert.deepEqual(await readFile(join(root, 'matching', 'fixture.png')), first['fixture.png']);

  const recordMismatch = (version) =>
    recordArchive(root, version, source, async (out) => {
      const output = await writeSceneCapture({ out, failureRoot, scene, runs: [first, second] });
      assert.deepEqual(output.differing, ['fixture.png', 'new.svg']);
      assert.deepEqual((await readdir(output.directory)).sort(), [
        'run-1-fixture.png',
        'run-2-fixture.png',
        'run-2-new.svg',
      ]);
      assert.deepEqual(await readFile(join(output.directory, 'run-1-fixture.png')), first['fixture.png']);
      assert.deepEqual(await readFile(join(output.directory, 'run-2-fixture.png')), second['fixture.png']);
      assert.deepEqual(await readFile(join(output.directory, 'run-2-new.svg')), second['new.svg']);
      assert.deepEqual(await readdir(out), []);
      return null;
    });
  assert.deepEqual(await Promise.all([recordMismatch('mismatch-one'), recordMismatch('mismatch-two')]), [false, false]);
  assert.deepEqual((await readdir(root)).sort(), ['diagnostics', 'matching']);
  assert.equal((await readdir(failureRoot)).length, 2);
});

test('HS2-5TFS63 maps the capture inventory and keeps internal scenes out of the showcase', async () => {
  const program = fileURLToPath(new URL('../demo-capture/coverage.mjs', import.meta.url));
  const strict = spawnSync(process.execPath, [program, '--check'], { encoding: 'utf8' });
  assert.equal(strict.status, 0, strict.stderr || strict.stdout);
  const coverage = JSON.parse(strict.stdout);
  assert.deepEqual(coverage.missing.components, []);
  assert.deepEqual(coverage.missing.flows, []);
  assert.deepEqual(coverage.flows.find(({ id }) => id === 'follow-a-cited-commit').captured, [
    'workbench-cited-commit/commit',
  ]);
  assert.deepEqual(coverage.flows.find(({ id }) => id === 'handle-a-repository-open-error').captured, [
    'workbench-source-recovery/error',
    'workbench-source-recovery/recovered',
  ]);
  assert.equal(
    coverage.flows.find(({ id }) => id === 'open-staged-unstaged-commit-range-or-branch').captured.length,
    5,
  );
  assert.equal(coverage.missing.componentProfiles, 0);
  assert(coverage.components.every(({ missing }) => missing.length === 0));
  const workbench = coverage.components.find(({ id }) => id === 'review-workbench');
  assert(workbench.captured.includes('workbench-error-narrow-dark/error'));
  assert(!workbench.missing.includes('narrow/dark/error'));
  assert(workbench.captured.includes('workbench-overflow-narrow-dark/overflow'));
  assert(!workbench.missing.includes('narrow/dark/overflow'));
  const sourceContext = coverage.components.find(({ id }) => id === 'source-context');
  assert.deepEqual(sourceContext.missing, []);
  assert(sourceContext.catalog.some(({ profile, kind }) => profile === 'narrow/dark/error' && kind === 'context'));
  assert(sourceContext.catalog.some(({ profile, kind }) => profile === 'wide/light/overflow' && kind === 'component'));
  assert.deepEqual(coverage.components.find(({ id }) => id === 'storage-dialog').missing, []);
  assert(!suiteScenes(comparisonScenes, 'public').some(({ id }) => id.startsWith('workbench-')));
});
