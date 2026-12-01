import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { ListInsetText } from '@kerfjs/ui/list-inset-text';

import { createHandoffState } from '../../../components/handoff/handoff-state.js';
import { ShareStatus } from '../../../components/handoff/share-status.js';
import { focusedExamples } from '../focused-examples.js';

function fixture(message: string) {
  const state = createHandoffState();
  state.status.value = message;
  return state;
}
const populated = fixture('AI instruction copied.');
const empty = fixture('');
const error = fixture('Feedback storage is unavailable.');
const loading = fixture('Preparing an AI instruction…');
const overflow = fixture(
  'The feedback bundle is ready to share. It includes review notes, context and supported attachments.',
);

function insetStatus(state: ReturnType<typeof fixture>) {
  return (
    <ListInsetText sides="rl">
      <ShareStatus state={state} />
    </ListInsetText>
  );
}

export function ShareStatusDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'share-status' }}>
      {focusedExamples({
        populated: insetStatus(populated),
        overflow: insetStatus(overflow),
        empty: <ShareStatus state={empty} />,
        loading: insetStatus(loading),
        error: insetStatus(error),
        viewport: { width: 'sidebar' },
      })}
    </CatalogExampleStack>
  );
}
