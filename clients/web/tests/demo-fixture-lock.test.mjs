import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

import { acquireFixtureLock } from '../demo-capture/fixture-lock.mjs';

test('GB2-7JSV48 a waiting capture can abort and acquire the fixture after its previous owner crashes', async (context) => {
  const module = new URL('../demo-capture/fixture-lock.mjs', import.meta.url).href;
  const owner = spawn(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      'await (await import(process.argv[1])).acquireFixtureLock(); console.log("locked");',
      module,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = once(owner, 'exit');
  context.after(async () => {
    owner.kill('SIGKILL');
    await exited;
  });
  const [ready] = await Promise.race([
    once(owner.stdout, 'data'),
    exited.then(() => {
      throw new Error('Fixture owner exited before taking the lock.');
    }),
  ]);
  assert.equal(ready.toString().trim(), 'locked');
  await assert.rejects(
    async () => {
      const release = await acquireFixtureLock(AbortSignal.timeout(100));
      await release();
    },
    { name: 'TimeoutError' },
  );

  const nextOwner = acquireFixtureLock(AbortSignal.timeout(5000));
  owner.kill('SIGKILL');
  await exited;
  const release = await nextOwner;
  await release();
});
