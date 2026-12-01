import '@kerfjs/ui/select/register';
import './source-form.css';

import { Button } from '@kerfjs/ui/button';
import { List } from '@kerfjs/ui/list';
import { Select } from '@kerfjs/ui/select';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { TextField } from '@kerfjs/ui/text-field';

import { gitModes, type ReviewSource, type ReviewSourceState } from './review-source.js';

const sourceOptions = [
  { value: 'git', label: 'Git Repository' },
  { value: 'paths', label: 'Files or Folders' },
] as const;

export function renderOpenComparison(id: string, pending: boolean) {
  return (
    <Button form={id} type="submit" tone="brand" emphasis="primary" loading={pending} disabled={pending}>
      Open Comparison
    </Button>
  );
}

export function SourceForm({
  id,
  state,
  submitInFooter = false,
}: {
  id: string;
  state: ReviewSourceState;
  submitInFooter?: boolean;
}) {
  const field = (name: string, label: string) => (
    <TextField
      name={name}
      label={label}
      required
      autocomplete="off"
      spellcheck={false}
      value={state.fields.value[name] ?? ''}
    />
  );
  return (
    <form id={id} class="source-form" data-review-source-form="">
      <List gap="xs" controlInsets="rl">
        <Select name="source-kind" label="Compare" choices={sourceOptions} value={state.sourceKind.value} />
        {state.sourceKind.value === 'paths' ? (
          <>
            {field('before-path', 'Before Path')}
            {field('after-path', 'After Path')}
          </>
        ) : (
          <>
            {field('repository', 'Repository Path')}
            <Select name="git-mode" label="Git Changes" choices={gitModes} value={state.gitMode.value} />
            {state.gitMode.value === 'range' ? (
              <>
                {field('from-revision', 'From Revision')}
                {field('to-revision', 'To Revision')}
              </>
            ) : null}
            {state.gitMode.value === 'commit' || state.gitMode.value === 'branch'
              ? field('revision', 'Revision')
              : null}
          </>
        )}
        {submitInFooter ? null : renderOpenComparison(id, state.pending.value)}
      </List>
      {state.error.value === '' ? null : <StateBanner tone="danger" urgency="alert" title={state.error.value} />}
    </form>
  );
}

export function wireSourceForm(root: HTMLElement, id: string, state: ReviewSourceState) {
  const controller = new AbortController();
  const { signal } = controller;
  const scope = (target: EventTarget | null): target is HTMLElement =>
    target instanceof HTMLElement && target.closest('form')?.id === id;

  root.addEventListener(
    'input',
    (event) => {
      const target = event.target;
      if (!scope(target) || !(target instanceof HTMLInputElement)) return;
      state.fields.value = { ...state.fields.value, [target.name]: target.value };
    },
    { signal },
  );

  root.addEventListener(
    'change',
    (event) => {
      const target = event.target;
      if (!scope(target) || target.tagName !== 'KUI-SELECT' || !('value' in target)) return;
      const value = target.value;
      if (target.getAttribute('name') === 'source-kind' && (value === 'git' || value === 'paths')) {
        state.sourceKind.value = value;
      }
      const mode = gitModes.find((item) => item.value === value);
      if (target.getAttribute('name') === 'git-mode' && mode !== undefined) state.gitMode.value = mode.value;
    },
    { signal },
  );

  root.addEventListener(
    'submit',
    (event) => {
      const target = event.target;
      if (!scope(target) || !(target instanceof HTMLFormElement)) return;
      event.preventDefault();
      const values = state.fields.value;
      const source: ReviewSource =
        state.sourceKind.value === 'paths'
          ? { kind: 'paths', before: values['before-path'] ?? '', after: values['after-path'] ?? '' }
          : {
              kind: 'git',
              directory: values.repository ?? '',
              mode: {
                kind: state.gitMode.value,
                revision: values.revision,
                before: values['from-revision'],
                after: values['to-revision'],
              },
            };
      void state.open(source);
    },
    { signal },
  );

  return () => {
    controller.abort();
  };
}
