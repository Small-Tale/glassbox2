import './settings-view.css';

import { List } from '@kerfjs/ui/list';
import { ListItem } from '@kerfjs/ui/list-item';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Row } from '@kerfjs/ui/row';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { ToolbarText } from '@kerfjs/ui/toolbar-text';
import { Workbench, type WorkbenchMainToolbar } from '@kerfjs/ui/workbench';
import type { SafeHtml } from 'kerfjs';
import { BookOpen, Bot, HardDrive, PlugZap, Settings, SlidersHorizontal } from 'lucide';

import { settingsActions, type SettingsViewState } from './settings-view-state.js';

export { wireSettingsView } from './settings-view-state.js';

const categories = [
  { value: 'general', label: 'General', icon: SlidersHorizontal, glyph: 'sliders-horizontal' },
  { value: 'ai', label: 'AI Settings', icon: Bot, glyph: 'bot' },
  // GB2-0YE5RK: the guidance topics have their own page.
  { value: 'guidance', label: 'Code Guidance', icon: BookOpen, glyph: 'book-open' },
  // GB2-GDQG2Y: named for every plugin type, though diagram renderers are the only one today.
  { value: 'renderers', label: 'Plugins', icon: PlugZap, glyph: 'plug-zap' },
  { value: 'storage', label: 'Review Storage', icon: HardDrive, glyph: 'hard-drive' },
] as const;

export interface SettingsSection {
  content: SafeHtml;
  headerActions?: SafeHtml | undefined;
  footer?: SafeHtml | undefined;
}

export function renderSettingsModeButton(active: boolean) {
  return (
    <ToolbarButton
      action={settingsActions.open}
      ariaLabel="Settings"
      title={active ? 'Return to Review' : 'Settings'}
      pressed={active}
      icon={<LucideIcon icon={Settings} name="settings" />}
    />
  );
}

export function SettingsView({
  id,
  state,
  section,
  toolbar,
}: {
  id: string;
  state: SettingsViewState;
  section: SettingsSection;
  toolbar?: Pick<WorkbenchMainToolbar, 'leading' | 'trailing' | 'end'>;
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
              {toolbar?.leading}
              <ToolbarText text={title} size="xlarge-fixed" headingLevel={1} />
            </>
          ),
          trailing: (
            <>
              {section.headerActions}
              {toolbar?.trailing ?? (
                <ToolbarControlGroup label="Review Settings" content="icon" single>
                  {renderSettingsModeButton(true)}
                </ToolbarControlGroup>
              )}
            </>
          ),
          end: toolbar?.end,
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
        // GB2-26T0DM: the Inspector stays in Settings, empty, so the window keeps its shape (as in Hot Sheet 2).
        rightRail={{
          label: 'Inspector',
          size: state.inspector.size.value,
          collapsed: state.inspector.collapsed.value,
          overlaid: state.inspector.overlay.value,
          responsiveOverlayAt: 1080,
          resizable: { min: 240, max: 480 },
          toolbar: {
            label: 'Inspector',
            title: <ToolbarText text="Inspector" size="xlarge-fixed" headingLevel={2} />,
            toggle: { name: 'Inspector', action: `${id}:inspector` },
          },
          content: <></>,
        }}
      />
    </div>
  );
}
