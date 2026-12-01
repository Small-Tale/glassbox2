import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';

export function rustBuildEnv(cwd, env, run = spawnSync) {
  const wrapper = env.RUSTC_WRAPPER ?? env.CARGO_BUILD_RUSTC_WRAPPER;
  if (wrapper === undefined || !/^sccache(?:\.exe)?$/iu.test(basename(wrapper))) return env;

  // Cargo queries the compiler through its wrapper before building.
  const rustc = env.RUSTC || env.CARGO_BUILD_RUSTC || 'rustc';
  const probe = run(wrapper, [rustc, '-vV'], { cwd, env, stdio: 'ignore', timeout: 10_000 });
  if (probe.status === 0) return env;

  // An empty wrapper overrides Cargo configuration for this invocation.
  return { ...env, RUSTC_WRAPPER: '' };
}
