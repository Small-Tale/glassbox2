import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { ThreadLabels } from '../../../components/discussion/thread-labels.js';
import { focusedExamples } from '../focused-examples.js';
import { assistantThread, longThread, reviewerThread } from './thread-fixtures.js';

export function ThreadLabelsDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'thread-labels' }}>
      {focusedExamples({
        populated: (
          <>
            <ThreadLabels thread={reviewerThread} />
            <ThreadLabels thread={assistantThread} />
          </>
        ),
        overflow: <ThreadLabels thread={longThread} />,
      })}
    </CatalogExampleStack>
  );
}
