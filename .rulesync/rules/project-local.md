---
root: true
targets: ["*"]
description: "Project-local guidance preserved from AGENTS.md"
---

## Kerf UI

Before UI work, read `clients/web/node_modules/@kerfjs/ui/llms.txt` and follow its retrieval order. For design mocks, read `clients/web/node_modules/@kerfjs/ui/ai/design-mock/SKILL.md`.

<!-- hotsheet:specifics -->
## Glassbox code and requirements

Use `docs/ai/codebase-map.md` for codebase orientation and
`docs/ai/requirements-summary.md` for shipped and planned behavior.

## CI outage fallback

When remote CI is unavailable, automatically run the applicable verification
gates on the current machine's platform. Skip remote CI and testing on every
other platform. This fallback applies to ticket verification and completion
even where the normal workflow requires a green remote run. Record the outage,
the platform, the checks run, and any checks that remain blocked in the ticket.
Resume the normal CI and platform requirements when CI returns. A failing check
still requires diagnosis and resolution.
