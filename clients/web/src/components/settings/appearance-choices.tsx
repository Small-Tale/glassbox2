import './appearance-choices.css';

import { RadioGroup } from '@kerfjs/ui/radio-group';

import { type Appearance, isAppearance } from './appearance-state.js';

const themes = [
  { value: 'system', label: 'System', artwork: ['light', 'dark'] },
  { value: 'light', label: 'Light', artwork: ['light'] },
  { value: 'dark', label: 'Dark', artwork: ['dark'] },
] as const;

export function AppearanceChoices({ name, action, value }: { name: string; action: string; value: Appearance }) {
  return (
    <div class="appearance-choices">
      <RadioGroup
        action={action}
        ariaLabel="Color Scheme"
        name={name}
        presentation="tiles"
        choices={themes.map(({ value: theme, label, artwork }) => ({
          value: theme,
          label,
          preview: (
            <span class="appearance-choices__artwork" data-appearance-preview={theme}>
              {artwork.map((scheme) => (
                <span class="appearance-choices__window" data-scheme={scheme}>
                  <span class="appearance-choices__toolbar" />
                  <span class="appearance-choices__files" />
                  <span class="appearance-choices__diff" />
                  <span class="appearance-choices__inspector" />
                </span>
              ))}
            </span>
          ),
        }))}
        value={value}
      />
    </div>
  );
}

export function wireAppearanceChoices(root: HTMLElement, action: string, choose: (appearance: Appearance) => void) {
  const controller = new AbortController();
  root.addEventListener(
    'change',
    (event) => {
      const input = event.target;
      if (
        input instanceof HTMLInputElement &&
        input.dataset.action === action &&
        input.checked &&
        isAppearance(input.value)
      ) {
        choose(input.value);
      }
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}
