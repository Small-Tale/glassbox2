import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { resolveUxReviewProject, UX_REVIEW_PROJECT_PATH, uxReviewProjectResponse } from '@kerfjs/ui/vite-ux-review';

import { rustBuildEnv } from './rust-build-env.mjs';

const web = resolve(import.meta.dirname, '..');
const root = resolve(web, '../..');
const profile = process.argv[2];
if (profile !== 'dev' && profile !== 'release') throw new Error('Expected a dev or release rebuild');

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(`${program} ${args[0]} failed (${result.status ?? result.signal})`);
  return result.stdout;
}

const cargoEnv = rustBuildEnv(root, process.env);
if (cargoEnv !== process.env) console.warn('sccache could not run rustc. Rebuilding without the compiler cache.');

const metadata = run('cargo', ['metadata', '--locked', '--no-deps', '--format-version=1'], {
  env: cargoEnv,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
const { target_directory: target } = JSON.parse(metadata);
run('cargo', ['build', '--locked', '--profile', profile, '-p', 'glassbox-server', '-p', 'glassbox-cli', '--bins'], {
  env: cargoEnv,
});

const local = join(target, 'glassbox-local', profile);
mkdirSync(local, { recursive: true });
const generation = mkdtempSync(join(local, 'build-'));
const current = join(local, 'current');
try {
  const server = process.platform === 'win32' ? 'glassbox-server.exe' : 'glassbox-server';
  copyFileSync(join(target, profile === 'dev' ? 'debug' : 'release', server), join(generation, server));
  const viteOptions = profile === 'dev' ? ['--mode', 'development', '--sourcemap', '--minify', 'false'] : [];
  run(
    process.execPath,
    [join(web, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', join(generation, 'web'), ...viteOptions],
    { cwd: web },
  );
  if (profile === 'dev') {
    const request = new Request(new URL(UX_REVIEW_PROJECT_PATH, 'http://localhost/ux-demo/'));
    const response = uxReviewProjectResponse(request, resolveUxReviewProject({ root: web }));
    const metadata = join(generation, 'web', 'ux-demo', UX_REVIEW_PROJECT_PATH);
    mkdirSync(dirname(metadata), { recursive: true });
    writeFileSync(metadata, await response.text());
  }
  run(
    'cargo',
    [
      'install',
      '--locked',
      '--force',
      '--path',
      'crates/glassbox-cli',
      '--target-dir',
      target,
      ...(profile === 'dev' ? ['--debug'] : []),
    ],
    {
      env: { ...cargoEnv, GLASSBOX_LOCAL_PROFILE: local },
    },
  );
  const marker = join(generation, 'current');
  writeFileSync(marker, `${basename(generation)}\n`);
  renameSync(marker, current);
} catch (error) {
  rmSync(generation, { recursive: true, force: true });
  throw error;
}

// Keep recent builds long enough for their hosts to stop or another rebuild to finish.
const cutoff = Date.now() - 86_400_000;
for (const entry of readdirSync(local, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^build-[a-zA-Z0-9]{6}$/u.test(entry.name)) continue;
  const directory = join(local, entry.name);
  try {
    if (statSync(directory).mtimeMs < cutoff) rmSync(directory, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Could not remove an older Glassbox build: ${error.message}`);
  }
}
