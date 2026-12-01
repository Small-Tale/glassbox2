import './line-discussion.css';

import { ContentItem } from '@kerfjs/ui/content-item';
import { Row } from '@kerfjs/ui/row';
import { Text } from '@kerfjs/ui/text';

import { sourceLinkParts, type Thread } from './discussion-state.js';
import { ThreadLabels } from './thread-labels.js';

export function LineDiscussion({
  threads,
  active,
  highlightRisk = false,
}: {
  threads: Thread[];
  active: number | null;
  highlightRisk?: boolean;
}) {
  if (threads.length === 0) return null;
  return (
    <div class="line-discussion">
      {threads.map((thread) => (
        <ContentItem
          interactive
          selectionMode="toggle"
          action={`discussion-show:${thread.id}`}
          selected={active === thread.id}
          frame="framed"
          appearance={
            highlightRisk && thread.origin.kind === 'ai' && thread.origin.risk !== null ? 'warning' : 'surface'
          }
        >
          <Row wrap vAlign="middle">
            <Text variant="span" weight="strong">
              {thread.opening.author}
            </Text>
            <ThreadLabels thread={thread} />
            {thread.replies.length === 0 ? null : (
              <Text variant="span" tone="quiet">
                {`${thread.replies.length} ${thread.replies.length === 1 ? 'reply' : 'replies'}`}
              </Text>
            )}
          </Row>
          <Text wrap="anywhere" flush>
            {thread.origin.kind === 'ai'
              ? sourceLinkParts(thread.opening.markdown, thread.origin.related_locations ?? [])
                  .map((part) => (typeof part === 'string' ? part : part.label))
                  .join('')
              : thread.opening.markdown}
          </Text>
          {thread.replies[0] === undefined ? null : (
            <Text wrap="anywhere" tone="quiet" flush>
              {thread.replies[0].message.markdown}
            </Text>
          )}
        </ContentItem>
      ))}
    </div>
  );
}
