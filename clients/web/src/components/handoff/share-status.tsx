import { Text } from '@kerfjs/ui/text';

import type { HandoffState } from './handoff-state.js';

export function ShareStatus({ state }: { state: HandoffState }) {
  const message = state.status.value;
  return message === '' ? null : (
    <Text variant="span" role="status" wrap="anywhere">
      {message}
    </Text>
  );
}
