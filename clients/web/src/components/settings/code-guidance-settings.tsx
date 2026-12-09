import { CheckboxGroup } from '@kerfjs/ui/checkbox-group';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { List } from '@kerfjs/ui/list';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { StateBanner } from '@kerfjs/ui/state-banner';

import { type AnalysisSettingsState, guidanceTopics } from './analysis-settings-state.js';

/**
 * The Code Guidance settings page, where a person chooses the topics guidance covers (GB2-0YE5RK). The topics
 * are part of the AI settings, so `wireAnalysisSettingsDialog` with the same id saves each change.
 */
export function CodeGuidanceSettings({ id, state }: { id: string; state: AnalysisSettingsState }) {
  const view = state.view.value;
  return (
    <List gap rootAttributes={{ 'data-analysis-settings': id }}>
      {state.error.value === '' ? null : (
        <StateBanner tone="danger" urgency="alert" title="Code Guidance Error" detail={state.error.value} />
      )}
      {state.pending.value === 'settings' ? <EmptyState busy title="Loading Code Guidance" /> : null}
      {view === null ? null : (
        <ListInsetControl>
          <CheckboxGroup
            name="analysis-topic"
            label="Topics"
            appearance="list-row"
            choices={guidanceTopics.map(({ label, value }) => ({ label, value }))}
            value={state.draft.value.guidance_topics}
          />
        </ListInsetControl>
      )}
    </List>
  );
}
