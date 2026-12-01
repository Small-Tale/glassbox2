import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { Bot } from 'lucide';

export function AnalysisSettingsAction({ id }: { id: string }) {
  return (
    <ToolbarControlGroup label="AI Settings" appearance="borderless" content="icon" single>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="AI Settings"
        title="AI Settings"
        icon={<LucideIcon icon={Bot} name="bot" />}
      />
    </ToolbarControlGroup>
  );
}
