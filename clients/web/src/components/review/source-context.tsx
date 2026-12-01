import { Row } from '@kerfjs/ui/row';
import { Text } from '@kerfjs/ui/text';
import type { SafeHtml } from 'kerfjs';

export interface SourceContextProps {
  identity: string;
  comparison: string;
  action?: SafeHtml;
}

export function SourceContext({ identity, comparison, action }: SourceContextProps) {
  const branch = (
    <Text
      weight="strong"
      size="default"
      wrap="anywhere"
      maxLines={action === undefined ? undefined : 2}
      title={action === undefined ? undefined : identity}
    >
      {identity}
    </Text>
  );
  return (
    <div class="source-context">
      {action === undefined ? (
        branch
      ) : (
        <Row hAlign="full" vAlign="middle" gap="2xs">
          {branch}
          {action}
        </Row>
      )}
      <Text tone="quiet" size="compact" wrap="anywhere">
        {comparison}
      </Text>
    </div>
  );
}
