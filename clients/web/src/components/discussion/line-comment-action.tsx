import { Button } from '@kerfjs/ui/button';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { MessageSquarePlus } from 'lucide';

import { type Anchor } from './discussion-state.js';

export function LineCommentAction({ side, line }: { side: Anchor['side']; line: number }) {
  const label = `Add Comment to ${side === 'before' ? 'Before' : 'After'} Line ${line}`;
  return (
    <Button
      size="compact"
      emphasis="plain"
      action={`discussion-add:${side}:${line}`}
      title={label}
      ariaLabel={label}
      icon={<LucideIcon icon={MessageSquarePlus} name="message-square-plus" />}
    />
  );
}
