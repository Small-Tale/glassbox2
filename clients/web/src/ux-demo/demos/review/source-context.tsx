import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { StateBanner } from '@kerfjs/ui/state-banner';

import { SourceContext } from '../../../components/review/source-context.js';

export function SourceContextDemo() {
  return (
    <CatalogExampleStack label="Review Source Context" rootAttributes={{ 'data-demo': 'source-context' }}>
      <CatalogExample label="Git Working Tree" align="inline-control" viewport={{ width: 'sidebar' }}>
        <SourceContext identity="feature/review-bundles" comparison="Working tree" />
      </CatalogExample>
      <CatalogExample label="Folder Comparison" align="inline-control" viewport={{ width: 'sidebar' }}>
        <SourceContext identity="release-candidate → next-release" comparison="Folder comparison" />
      </CatalogExample>
      <CatalogExample label="No Review Source" viewport={{ width: 'sidebar' }}>
        <EmptyState title="No Review Open" />
      </CatalogExample>
      <CatalogExample label="Opening a Review Source" viewport={{ width: 'sidebar' }}>
        <EmptyState title="Opening Comparison" busy />
      </CatalogExample>
      <CatalogExample label="Review Source Unavailable" viewport={{ width: 'sidebar' }}>
        <StateBanner title="Repository Folder Not Found" tone="danger" urgency="alert" />
      </CatalogExample>
      <CatalogExample label="Long Review Source" align="inline-control" viewport={{ width: 'sidebar' }}>
        <SourceContext
          identity="feature/review-navigation-between-long-lived-release-branches"
          comparison="Commit range"
        />
      </CatalogExample>
    </CatalogExampleStack>
  );
}
