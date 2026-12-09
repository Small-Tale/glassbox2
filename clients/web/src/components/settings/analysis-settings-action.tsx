import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { Bot } from 'lucide';

export function AnalysisSettingsAction({ id }: { id: string }) {
  return (
    <ToolbarControlGroup label="AI Tools" appearance="borderless" content="icon" single>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="AI Tools"
        title="AI Tools"
        icon={<LucideIcon icon={Bot} name="bot" />}
      />
    </ToolbarControlGroup>
  );
}
