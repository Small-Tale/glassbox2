import { spawn } from 'node:child_process';

function runCargo(cwd, args, env, captureStdout) {
  return new Promise((resolve, reject) => {
    const child = spawn('cargo', args, { cwd, env, stdio: ['inherit', captureStdout ? 'pipe' : 'inherit', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk).slice(-16_384);
    });
    child.once('error', reject);
    child.once('close', (status, signal) => {
      resolve({ status, signal, stdout, stderr });
    });
  });
}

function sccacheQueryFailed(stderr) {
  const failure = /(?:process didn't exit successfully:|could not execute process) `([^`\r\n]+ -vV)` ([^\r\n]+)/u.exec(
    stderr,
  );
  return (
    failure !== null &&
    /(?:^|[/\\])sccache(?:\.exe)?["']?\s/iu.test(failure[1]) &&
    (failure[2] === '(never executed)' || /^sccache: error:/mu.test(stderr))
  );
}

export function createRebuildCargo(cwd, env = process.env, run = runCargo) {
  let cargoEnv = env;
  return async (args, { env: extraEnv, captureStdout = false } = {}) => {
    let result = await run(cwd, args, { ...cargoEnv, ...extraEnv }, captureStdout);
    if (result.status !== 0 && cargoEnv.RUSTC_WRAPPER !== '' && sccacheQueryFailed(result.stderr)) {
      console.warn('sccache could not run rustc. Rebuilding without the compiler cache.');
      cargoEnv = { ...cargoEnv, RUSTC_WRAPPER: '' };
      result = await run(cwd, args, { ...cargoEnv, ...extraEnv }, captureStdout);
    }
    if (result.status !== 0) throw new Error(`cargo ${args[0]} failed (${result.status ?? result.signal})`);
    return result.stdout;
  };
}
