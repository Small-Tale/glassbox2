import assert from 'node:assert/strict';

export async function assertSourceFormAlignment(form, { includesSubmit = true } = {}) {
  const alert = form.getByRole('alert');
  const repository = form.getByRole('textbox', { name: 'Repository Path' });
  await alert.waitFor();
  const targets = [
    alert,
    repository,
    form.getByRole('combobox', { name: 'Compare', exact: true }),
    repository.locator('..'),
    form.getByRole('combobox', { name: 'Git Changes', exact: true }),
  ];
  if (includesSubmit) targets.push(form.getByRole('button', { name: 'Open Comparison', exact: true }));
  const handles = await Promise.all(targets.map((target) => target.elementHandle()));
  const { banner, controls, field, messageLeft } = await form
    .evaluate((_, [alert, repository, ...controls]) => {
      const edges = (element) => {
        const { x, width } = element.getBoundingClientRect();
        return { x, width };
      };
      const message = document.createRange();
      message.selectNodeContents(alert);
      return {
        banner: edges(alert),
        controls: controls.map(edges),
        field: edges(repository),
        messageLeft: message.getBoundingClientRect().left,
      };
    }, handles)
    .finally(() => Promise.all(handles.map((handle) => handle.dispose())));

  for (const [index, edges] of controls.entries()) {
    assert(edges.width > 0, 'the comparison control is visible');
    assert(Math.abs(edges.x - banner.x) <= 1, `control ${index + 1} shares the alert's leading edge`);
    assert(
      Math.abs(edges.x + edges.width - banner.x - banner.width) <= 1,
      `control ${index + 1} shares the alert's trailing edge`,
    );
  }
  assert(Math.abs(field.x - messageLeft) <= 1, 'the message starts on the repository input text guide');
}
