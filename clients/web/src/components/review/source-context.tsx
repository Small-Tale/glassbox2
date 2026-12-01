import { List } from '@kerfjs/ui/list';
import { Row } from '@kerfjs/ui/row';
import { Text } from '@kerfjs/ui/text';
import type { SafeHtml } from 'kerfjs';

export interface SourceContextProps {
  identity: string;
  comparison: string;
  action?: SafeHtml;
}

export function SourceContext({ identity, comparison, action }: SourceContextProps) {
  const hasAction = action !== undefined;
  const branch = (
    <Text
      weight="strong"
      size="default"
      wrap="anywhere"
      flush
      maxLines={hasAction ? 2 : undefined}
      title={hasAction ? identity : undefined}
    >
      {identity}
    </Text>
  );
  return (
    <div class="source-context">
      <List gap="2xs" controlInsets={hasAction ? 'trb' : 'l'} textInsets={hasAction ? 'l' : undefined}>
        {hasAction ? (
          <Row hAlign="full" vAlign="middle" gap="2xs">
            {branch}
            {action}
          </Row>
        ) : (
          branch
        )}
        <Text tone="quiet" size="compact" wrap="anywhere" flush>
          {comparison}
        </Text>
      </List>
    </div>
  );
}
