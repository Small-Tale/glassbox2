import assert from 'node:assert/strict';
import test from 'node:test';

import { createRebuildCargo } from '../scripts/rebuild-cargo.mjs';

const permissionError = {
  status: 101,
  stderr: [
    "error: process didn't exit successfully: `sccache /toolchain/bin/rustc -vV` (exit status: 2)",
    '--- stderr',
    'sccache: error: Operation not permitted (os error 1)',
  ].join('\n'),
};
const success = { status: 0, stdout: 'fixture' };

test('GB2-5T4RVM retries Cargo’s failing compiler query and keeps the fallback for CLI install', async (context) => {
  const warn = context.mock.method(console, 'warn', () => {});
  const env = { CARGO_INSTALL_ROOT: 'isolated-install' };
  const run = context.mock.fn((_cwd, _args, commandEnv) =>
    Promise.resolve(commandEnv.RUSTC_WRAPPER === '' ? success : permissionError),
  );
  const cargo = createRebuildCargo('repository', env, run);
  assert.equal(await cargo(['build']), 'fixture');
  await cargo(['install'], { env: { GLASSBOX_LOCAL_PROFILE: 'release' } });
  assert.deepEqual(
    run.mock.calls.map(({ arguments: args }) => args),
    [
      ['repository', ['build'], env, false],
      ['repository', ['build'], { ...env, RUSTC_WRAPPER: '' }, false],
      ['repository', ['install'], { ...env, RUSTC_WRAPPER: '', GLASSBOX_LOCAL_PROFILE: 'release' }, false],
    ],
  );
  assert.equal(warn.mock.callCount(), 1);
});

test('GB2-5T4RVM falls back if Cargo cannot execute its configured sccache', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const run = context.mock.fn((_cwd, _args, env) =>
    Promise.resolve(
      env.RUSTC_WRAPPER === ''
        ? success
        : {
            status: 101,
            stderr:
              'error: could not execute process `/path with spaces/sccache /toolchain/rustc -vV` (never executed)',
          },
    ),
  );
  await createRebuildCargo('repository', {}, run)(['build']);
  assert.equal(run.mock.callCount(), 2);
});

test('GB2-5T4RVM also recovers if the cache first fails during install', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const run = context.mock.fn((_cwd, [command], env) =>
    Promise.resolve(command === 'install' && env.RUSTC_WRAPPER === 'sccache' ? permissionError : success),
  );
  const cargo = createRebuildCargo('repository', { RUSTC_WRAPPER: 'sccache' }, run);
  await cargo(['metadata'], { captureStdout: true });
  await cargo(['build']);
  await cargo(['install'], { env: { GLASSBOX_LOCAL_PROFILE: 'release' } });
  assert.equal(run.mock.calls[0].arguments[3], true);
  assert.deepEqual(run.mock.calls[3].arguments[2], { RUSTC_WRAPPER: '', GLASSBOX_LOCAL_PROFILE: 'release' });
});

test('GB2-5T4RVM reports ordinary Cargo errors without retrying', async (context) => {
  const run = context.mock.fn(() => Promise.resolve({ status: 101, stderr: 'error: could not compile glassbox-cli' }));
  await assert.rejects(
    createRebuildCargo('repository', { RUSTC_WRAPPER: 'sccache' }, run)(['build']),
    /cargo build failed/,
  );
  assert.equal(run.mock.callCount(), 1);
});

test('GB2-5T4RVM gives up after one retry for a failing sccache query', async (context) => {
  const warn = context.mock.method(console, 'warn', () => {});
  const run = context.mock.fn(() => Promise.resolve(permissionError));
  await assert.rejects(
    createRebuildCargo('repository', { RUSTC_WRAPPER: 'sccache' }, run)(['build']),
    /cargo build failed/,
  );
  assert.equal(run.mock.callCount(), 2);
  assert.equal(warn.mock.callCount(), 1);
});
