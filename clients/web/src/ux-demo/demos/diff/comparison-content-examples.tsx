import { CatalogExample } from '@kerfjs/ui/catalog';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { StateBanner } from '@kerfjs/ui/state-banner';

export function comparisonContentExamples({ empty = true } = {}) {
  return [
    empty ? (
      <CatalogExample label="No File Selected" viewport={{ width: 'medium' }}>
        <EmptyState title="No File Selected" />
      </CatalogExample>
    ) : null,
    <CatalogExample label="Reading the Selected File" viewport={{ width: 'medium' }}>
      <EmptyState title="Loading Comparison" busy />
    </CatalogExample>,
    <CatalogExample label="Selected File Unavailable" viewport={{ width: 'medium' }}>
      <StateBanner title="Could Not Open the File" tone="danger" urgency="alert" />
    </CatalogExample>,
  ];
}
