import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { HardDrive } from 'lucide';

export function StorageAction({ id }: { id: string }) {
  return (
    <ToolbarControlGroup label="Review Storage" appearance="borderless" content="icon" single>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="Review Storage"
        title="Review Storage"
        icon={<LucideIcon icon={HardDrive} name="hard-drive" />}
      />
    </ToolbarControlGroup>
  );
}
