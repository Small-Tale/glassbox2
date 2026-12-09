import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { PlugZap } from 'lucide';

export function RendererAction({ id }: { id: string }) {
  return (
    <ToolbarControlGroup label="Plugins" appearance="borderless" content="icon" single>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="Plugins"
        title="Plugins"
        icon={<LucideIcon icon={PlugZap} name="plug-zap" />}
      />
    </ToolbarControlGroup>
  );
}
