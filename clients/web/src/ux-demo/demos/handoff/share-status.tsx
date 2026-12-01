import { CatalogExampleStack } from '@kerfjs/ui/catalog';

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

export function ShareStatusDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'share-status' }}>
      {focusedExamples({
        populated: <ShareStatus state={populated} />,
        overflow: <ShareStatus state={overflow} />,
        empty: <ShareStatus state={empty} />,
        loading: <ShareStatus state={loading} />,
        error: <ShareStatus state={error} />,
        viewport: { width: 'sidebar' },
      })}
    </CatalogExampleStack>
  );
}
