import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';

import { ThreadLabels } from '../../../components/discussion/thread-labels.js';
import { assistantThread, longThread, reviewerThread } from './thread-fixtures.js';

export function ThreadLabelsDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'thread-labels' }}>
      <CatalogExample label="Populated" align="inline-control">
        <ThreadLabels thread={reviewerThread} />
        <ThreadLabels thread={assistantThread} />
      </CatalogExample>
      <CatalogExample label="Overflow" align="inline-control">
        <ThreadLabels thread={longThread} />
      </CatalogExample>
    </CatalogExampleStack>
  );
}
