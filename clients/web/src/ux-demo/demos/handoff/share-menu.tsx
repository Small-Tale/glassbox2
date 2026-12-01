import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { createHandoffState } from '../../../components/handoff/handoff-state.js';
import { ShareMenu, wireShareMenu } from '../../../components/handoff/share-menu.js';
import { ShareStatus } from '../../../components/handoff/share-status.js';
import type { ReviewSource } from '../../../components/review/review-source.js';

const id = 'demo-share';
const source: ReviewSource = { kind: 'paths', before: 'before', after: 'after' };
const state = createHandoffState(() => Promise.resolve('Example Glassbox review feedback instruction.'));
const copyFixture = async (value: Promise<string>) => {
  await value;
};
const pending = createHandoffState(() => new Promise<string>(() => undefined), copyFixture);
const failure = (detail: string) => createHandoffState(() => Promise.reject(new Error(detail)), copyFixture);
const error = failure('Feedback storage is unavailable.');
const overflow = failure(
  'The generated instruction refers to a review bundle that moved while the comment was being saved. Reopen the current review and copy its instruction again.',
);
const fixtures = [
  { id: `${id}-pending`, label: 'Preparing an AI Instruction', state: pending },
  { id: `${id}-error`, label: 'AI Instruction Error', state: error },
  { id: `${id}-overflow`, label: 'Long Handoff Status', state: overflow },
];

export function ShareMenuDemo() {
  return (
    <CatalogExampleStack label="Share Feedback" rootAttributes={{ 'data-demo': 'share-menu' }}>
      <CatalogExample label="Review Open">
        <ShareMenu id={id} state={state} ready />
        <ShareStatus state={state} />
      </CatalogExample>
      <CatalogExample label="No Review Open">
        <ShareMenu id="demo-share-idle" state={state} ready={false} />
      </CatalogExample>
      {fixtures.map((fixture) => (
        <CatalogExample label={fixture.label} viewport={{ width: 'sidebar' }}>
          <ShareMenu id={fixture.id} state={fixture.state} ready />
          <ShareStatus state={fixture.state} />
        </CatalogExample>
      ))}
    </CatalogExampleStack>
  );
}

export function wireShareMenuDemo(root: HTMLElement) {
  const save = () => Promise.resolve(true);
  const stop = wireShareMenu(root, id, state, () => source, save);
  const stops = fixtures.map((fixture) => {
    void fixture.state.copyInstruction(source, save);
    return wireShareMenu(root, fixture.id, fixture.state, () => source, save);
  });
  return () => {
    stop();
    for (const dispose of stops) dispose();
  };
}
