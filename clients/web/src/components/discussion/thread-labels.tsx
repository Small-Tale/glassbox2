import { Badge } from '@kerfjs/ui/badge';

import { categories, type Thread } from './discussion-state.js';

export function ThreadLabels({ thread }: { thread: Thread }) {
  const origin = thread.origin;
  if (origin.kind === 'reviewer') {
    return (
      <Badge size="compact">
        {categories.find(({ value }) => value === origin.category)?.label ?? origin.category}
      </Badge>
    );
  }
  return (
    <>
      {origin.risk === null ? null : (
        <Badge size="compact" tone={origin.risk === 'high' ? 'danger' : 'warning'}>
          {`${origin.risk[0]?.toUpperCase() ?? ''}${origin.risk.slice(1)} risk`}
        </Badge>
      )}
      {origin.tags
        .filter((tag) => origin.risk === null || tag !== 'Risk Analysis')
        .map((tag) => (
          <Badge size="compact">{tag}</Badge>
        ))}
    </>
  );
}
