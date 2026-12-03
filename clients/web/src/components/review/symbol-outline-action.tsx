import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { ListTree } from 'lucide';

import { toolsCollapseBelow } from '../diff/toolbar-collapse.js';
import { outlineUnavailable } from './symbol-outline-body.js';

export function SymbolOutlineAction({
  id,
  enabled,
  disabledReason = outlineUnavailable,
}: {
  id: string;
  enabled: boolean;
  disabledReason?: string;
}) {
  const title = enabled ? 'Symbol Outline' : disabledReason;
  return (
    <ToolbarControlGroup label="Symbol Outline" content="icon" hideBelow={toolsCollapseBelow}>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="Symbol Outline"
        title={title}
        disabled={!enabled}
        icon={<LucideIcon icon={ListTree} name="list-tree" />}
      />
    </ToolbarControlGroup>
  );
}
