import { CatalogExampleStack } from '@kerfjs/ui/catalog';

import { DiffCell } from '../../../components/diff/diff-cell.js';
import type { DiffLine } from '../../../components/diff/text-diff-model.js';
import { focusedExamples } from '../focused-examples.js';

const line: DiffLine = {
  before_line: null,
  after_line: 42,
  text: 'const result = openComparison();',
  kind: 'added',
  ends_with_newline: true,
};
const longLine = {
  ...line,
  text: 'const comparisonSummaryForAnUnusuallyLongReviewBranchWithAComplexName = loadComparisonFromTheSelectedSource();',
};

export function DiffCellDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'diff-cell' }}>
      {focusedExamples({
        populated: <DiffCell line={line} side="after" path="review.ts" />,
        overflow: <DiffCell line={longLine} side="both" path="review.ts" />,
        empty: <DiffCell side="before" path="review.ts" />,
        viewport: { width: 'compact' },
      })}
    </CatalogExampleStack>
  );
}
