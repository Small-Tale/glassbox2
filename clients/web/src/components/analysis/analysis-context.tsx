import './analysis-context.css';

import { Badge } from '@kerfjs/ui/badge';
import { Button } from '@kerfjs/ui/button';
import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { Text } from '@kerfjs/ui/text';
import { ChevronLeft, ChevronRight } from 'lucide';

import type { AnalysisState, Mode, Selection } from './analysis-state.js';

const labels = { risk: 'Risk Analysis', guidance: 'Code Guidance' } as const;

function statusText(state: AnalysisState, mode: Mode): string {
  const current = state.modes[mode];
  if (!current.enabled.value) return '';
  if (current.error.value !== '') return current.error.value;
  const job = current.status.value;
  if (current.pending.value) {
    if (job?.status === 'running' && job.total > 0) return `Analyzing ${job.completed} of ${job.total}.`;
    return 'Starting analysis…';
  }
  if (job?.status === 'unavailable' || job?.status === 'failed') return job.message;
  if (job?.status === 'partial') {
    const failed = job.result.failures?.length ?? 0;
    return `Analysis unavailable for ${failed} ${failed === 1 ? 'file' : 'files'}. Showing available results.`;
  }
  if (job?.status === 'stale') return 'The comparison changed during analysis. Toggle again to retry.';
  return '';
}

function resultFor(state: AnalysisState, mode: Mode, selection: Selection) {
  const model = state.modes[mode];
  if (!model.enabled.value) return undefined;
  const status = model.status.value;
  if (status?.status !== 'complete' && status?.status !== 'partial') return undefined;
  return status.result.files.find(({ path, revision }) => path === selection.path && revision === selection.revision)
    ?.analysis;
}

export function AnalysisContext({
  id,
  state,
  selection,
  cardStep,
}: {
  id: string;
  state: AnalysisState;
  selection?: Selection;
  cardStep?: number;
}) {
  const riskStatus = cardStep === undefined ? statusText(state, 'risk') : '';
  const guidanceStatus = cardStep === undefined ? statusText(state, 'guidance') : '';
  const risk = cardStep === undefined || selection === undefined ? undefined : resultFor(state, 'risk', selection);
  const guidance = selection === undefined ? undefined : resultFor(state, 'guidance', selection);
  const guide = guidance?.kind === 'guidance' ? guidance : undefined;
  if (riskStatus === '' && guidanceStatus === '' && guide === undefined && risk?.kind !== 'risk') return null;
  const index = Math.min(cardStep ?? state.stepIndex.value, Math.max(0, (guide?.steps.length ?? 0) - 1));
  const step = guide?.steps[index];
  return (
    <div class="analysis-context">
      {riskStatus === '' ? null : (
        <Text role="status" flush>
          {`${labels.risk} · ${riskStatus}`}
        </Text>
      )}
      {guidanceStatus === '' ? null : (
        <Text role="status" flush>
          {`${labels.guidance} · ${guidanceStatus}`}
        </Text>
      )}
      {risk?.kind === 'risk' ? <Text flush>{`${labels.risk} · ${risk.rationale}`}</Text> : null}
      {guide === undefined ? null : (
        <div class="analysis-context__guide">
          <Badge size="compact" tone="info">
            Code Guidance
          </Badge>
          <Text variant="span">{step === undefined ? guide.overview : `Line ${step.line} · ${step.text}`}</Text>
          {guide.steps.length <= 1 ? null : (
            <div class="analysis-context__steps" aria-label="Guidance Steps">
              <Button
                action={`${id}:previous`}
                ariaLabel="Previous Guidance Step"
                title="Previous Guidance Step"
                size="compact"
                emphasis="plain"
                disabled={index === 0}
                icon={<LucideIcon icon={ChevronLeft} name="chevron-left" />}
              />
              <Text variant="span">{`${index + 1} of ${guide.steps.length}`}</Text>
              <Button
                action={`${id}:next`}
                ariaLabel="Next Guidance Step"
                title="Next Guidance Step"
                size="compact"
                emphasis="plain"
                disabled={index + 1 >= guide.steps.length}
                icon={<LucideIcon icon={ChevronRight} name="chevron-right" />}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
