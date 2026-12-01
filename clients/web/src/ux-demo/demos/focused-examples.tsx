import { Button } from '@kerfjs/ui/button';
import { CatalogExample, type CatalogExampleViewport } from '@kerfjs/ui/catalog';
import { delegate } from 'kerfjs';

type ExampleContent = Parameters<typeof CatalogExample>[0]['children'];

export function focusedExamples({
  populated,
  overflow,
  empty,
  loading,
  error,
  viewport,
}: {
  populated: ExampleContent;
  overflow: ExampleContent;
  empty?: ExampleContent;
  loading?: ExampleContent;
  error?: ExampleContent;
  viewport?: CatalogExampleViewport;
}) {
  return [
    <CatalogExample label="Populated" viewport={viewport}>
      {populated}
    </CatalogExample>,
    empty === undefined ? null : (
      <CatalogExample label="Empty" viewport={viewport}>
        {empty}
      </CatalogExample>
    ),
    loading === undefined ? null : (
      <CatalogExample label="Loading" viewport={viewport}>
        {loading}
      </CatalogExample>
    ),
    error === undefined ? null : (
      <CatalogExample label="Error" viewport={viewport}>
        {error}
      </CatalogExample>
    ),
    <CatalogExample label="Overflow" viewport={viewport}>
      {overflow}
    </CatalogExample>,
  ];
}

export function resetDemo(id: string) {
  return (
    <Button action={`${id}:reset`} emphasis="secondary">
      Reset Example
    </Button>
  );
}

export function wireDemoAction(root: HTMLElement, action: string, run: () => void) {
  return delegate(root, 'click', `[data-action="${action}"]`, () => {
    run();
  });
}
