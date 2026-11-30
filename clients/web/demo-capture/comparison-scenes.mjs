import { catalogScenes, comparisonWidths } from './catalog-scenes.mjs';
import { flowScenes } from './flow-scenes.mjs';
import { validateScene } from './scene.mjs';
import { scenes } from './scenes.mjs';

const states = ['loading', 'empty', 'error', 'overflow'];
const schemes = ['light', 'dark'];

/** These states open real repositories or hold the real files request at the browser boundary. */
const workbenchStates = Object.entries(comparisonWidths).flatMap(([widthName, width]) =>
  schemes.flatMap((scheme) =>
    states.map((state) =>
      validateScene({
        id: `workbench-${state}-${widthName}-${scheme}`,
        title: `${state} Workbench at ${widthName} width in ${scheme}`,
        suites: ['comparison'],
        kind: 'still',
        viewport: { width, height: 900 },
        scheme,
        frames: [{ name: state, state, steps: [] }],
      }),
    ),
  ),
);

export const comparisonScenes = [...scenes, ...workbenchStates, ...catalogScenes, ...flowScenes];
