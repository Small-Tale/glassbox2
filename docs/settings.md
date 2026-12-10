# Application settings

Glassbox stores application-wide preferences in `~/.glassbox2/settings.json`,
where `~` is the home directory resolved for the current OS account. The
shared `ApplicationSettings` model supports the appearance values `system`,
`light`, and `dark`. The default is `system`. The browser and Tauri use the same store.
Open Settings from the comparison toolbar and choose General, AI Tools,
Plugins, or Review Storage in its sidebar (`GB2-JKAS6E`; Plugins was Diagram Renderers until `GB2-GDQG2Y`). The
toolbar keeps Settings selected and disables actions that need the visible
comparison, including Find in Diff. Select Settings again to return to the
same comparison, or choose another view mode to return in that mode
(`GB2-V2FW0A`). On narrow screens, show Settings Categories to choose another
section. The Inspector rail stays in Settings, empty, at the same width; hiding or
showing it there carries back to the comparison, and the reverse (`GB2-26T0DM`).

Choose System, Light, or Dark under Appearance in General (`HS2-9T7RCB`, `GB2-8S6WPV`). System follows OS
changes without a reload. The choices preview the Workbench in their respective schemes. System shows both previews together (`GB2-JFHNMS`).

The file stores the model fields with a numeric `version` of 1. An absent
file yields defaults. Unversioned or version-zero documents are read and
upgraded on the next save. Unknown fields survive a save. Malformed JSON,
invalid appearance values, and unsupported future versions are reported
and preserved.

Saves create a private temporary file in the settings directory, sync its
contents, then atomically replace the settings file. Clients coordinate reads
and saves through a persistent `.settings.lock` file in the same directory.
Readers see a complete snapshot. Concurrent saves of appearance use the last
successful replacement.

The host reads settings from `GET /api/v1/settings`. A `PUT` with an
explicit `appearance` value persists it. The client applies changes
immediately and restores the last saved choice if a write fails.
The host accepts `GLASSBOX_SETTINGS_DIRECTORY` to use a separate store,
including during isolated desktop and browser verification.

The **AI Tools** section saves the default provider, ordered backups, each
provider's own model (`GB2-PRF4V6`) and effort level (`GB2-04KFSP`), and Code Guidance topics in the same file (`HS2-ZVZGNM`). Each change saves
itself as you make it, so the section has no Save or Cancel (`GB2-F9EGVV`). Changes made while
a save is in flight are saved next, newest last, and a failed save shows an error, keeps your
choices on screen, and retries with your next change. Leaving or reloading the
page while a change is unsaved sends the newest change at once, in a request
that outlives the page. Each write names its page and its place in that page's
order, and the host ignores an earlier write that arrives after a later one, so
a slow save can never replace a newer choice (`GB2-WJ48JJ`). These fields and
appearance are updated independently using the shared lock. Before a choice
is saved, the default is the launch provider, then installed Claude Code,
then the first detected provider (`GB2-NH3MXH`). Selecting Disabled
explicitly overrides that default. The section lists every detected
provider's models when it opens (`GB2-8KRRNE`).
See [AI providers](ai-providers.md#optional-review-analysis) for detection
and cache behavior.

**Code Guidance** is its own Settings category (`GB2-0YE5RK`). It saves its
**Topics** with the AI settings and runs no provider. Each topic row has a leading checkbox and toggles
when you click anywhere in the row or press Space on the focused checkbox.
Each toggle saves immediately (`GB2-JNTCQF`, `GB2-F9EGVV`). Until a selection
is saved, every topic is selected (`GB2-4Y32Y4`); a saved empty selection stays empty.

Plugins saves an absolute path for the diagram renderer and each of its tools as you
commit it, in the same file under `plugins`; an environment variable the host started
with wins and its field is read-only (`GB2-8YY3TM`). See
[Choosing paths](content-plugins.md#choosing-paths).

Review Storage shows saved review counts and project usage. Its [retention
policy](feedback.md#review-storage) defaults to the 50 most recent reviews for
new stores. For existing reviews, Glassbox asks for confirmation before
applying a count or age limit (`GB2-XKXKJ7`).
