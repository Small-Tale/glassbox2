import './settings-view.css';

import { List } from '@kerfjs/ui/list';
import { ListItem } from '@kerfjs/ui/list-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { ToolbarText } from '@kerfjs/ui/toolbar-text';
import { Workbench } from '@kerfjs/ui/workbench';
import type { SafeHtml } from 'kerfjs';
import { ArrowLeft, Bot, HardDrive, PlugZap, SlidersHorizontal } from 'lucide';

import { settingsActions, type SettingsViewState } from './settings-view-state.js';

export { wireSettingsView } from './settings-view-state.js';

const categories = [
  { value: 'general', label: 'General', icon: SlidersHorizontal, glyph: 'sliders-horizontal' },
  { value: 'ai', label: 'AI Settings', icon: Bot, glyph: 'bot' },
  { value: 'renderers', label: 'Diagram Renderers', icon: PlugZap, glyph: 'plug-zap' },
  { value: 'storage', label: 'Review Storage', icon: HardDrive, glyph: 'hard-drive' },
] as const;

export interface SettingsSection {
  content: SafeHtml;
  headerActions?: SafeHtml | undefined;
  footer?: SafeHtml | undefined;
}

export function SettingsView({
  id,
  state,
  section,
}: {
  id: string;
  state: SettingsViewState;
  section: SettingsSection;
}) {
  const selected = state.category.value;
  const title = categories.find((category) => category.value === selected)?.label ?? 'Settings';
  return (
    <div class="settings-view" data-key={id}>
      <Workbench
        id={id}
        label="Settings"
        mainLabel={title}
        main={
          <List contentWidth="wide" contentAlign="start">
            {section.content}
          </List>
        }
        mainMinSize={280}
        mainToolbar={{
          label: 'Settings',
          responsive: 'wrap',
          leading: (
            <>
              <ToolbarControlGroup label="Return to Review" content="icon" appearance="borderless" single>
                <ToolbarButton
                  action={settingsActions.close}
                  ariaLabel="Back to Review"
                  icon={<LucideIcon icon={ArrowLeft} name="arrow-left" />}
                />
              </ToolbarControlGroup>
              <ToolbarText text={title} size="xlarge-fixed" headingLevel={1} />
            </>
          ),
          trailing: section.headerActions,
        }}
        mainFooter={
          section.footer === undefined ? undefined : (
            <List contentWidth="wide" contentAlign="start">
              <Row hAlign="right" controlInsets="trbl">
                {section.footer}
              </Row>
            </List>
          )
        }
        leftRail={{
          label: 'Settings Categories',
          size: 236,
          collapsed: state.rail.collapsed.value,
          overlaid: state.rail.overlay.value,
          responsiveOverlayAt: 730,
          toolbar: {
            label: 'Settings Categories',
            title: <ToolbarText text="Settings" size="xlarge-fixed" headingLevel={2} />,
            toggle: { name: 'Settings Categories', action: `${id}:categories` },
          },
          pane: { contentElement: 'nav', contentLabel: 'Settings Categories' },
          content: (
            <List>
              {categories.map(({ value, label, icon, glyph }) => (
                <ListItem
                  label={label}
                  action={settingsActions.choose}
                  itemId={value}
                  selected={value === selected}
                  icon={<LucideIcon icon={icon} name={glyph} />}
                />
              ))}
            </List>
          ),
        }}
      />
    </div>
  );
}
