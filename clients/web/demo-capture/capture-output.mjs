import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { differingArtifacts, showcaseArtifact } from './scene.mjs';

export async function writeDifferingArtifacts(directory, runs, names) {
  for (const [index, artifacts] of runs.entries()) {
    for (const name of names) {
      if (artifacts[name] !== undefined) {
        await writeFile(join(directory, `run-${index + 1}-${name}`), artifacts[name]);
      }
    }
  }
}

export async function writeSceneCapture({ out, failureRoot, scene, runs, showcase }) {
  const differing = differingArtifacts(runs);
  if (differing.length > 0) {
    await mkdir(failureRoot, { recursive: true });
    const directory = await mkdtemp(join(failureRoot, `${scene.id}-`));
    await writeDifferingArtifacts(directory, runs, differing);
    return { differing, directory };
  }

  const names = showcase ? [showcaseArtifact(scene)] : Object.keys(runs[0]);
  for (const name of names) await writeFile(join(out, name), runs[0][name]);
  return { count: names.length };
}
