# AI provider plugins

Glassbox uses a shared Rust provider registry and a versioned subprocess
protocol. This follows the manifest and behavioral plugin boundary in Hot
Sheet 2’s AI-tool plugin design. The protocol is available to the local host
and headless callers. [Optional analysis](#optional-review-analysis) uses that contract for risk, reading order, and guided review. The text diff’s Risk Analysis and Code Guidance controls are independent.
Either or both can be on while the text comparison stays visible. Risk
emphasizes the existing risk note. Code Guidance shows a step for the
selected revision, with navigation when several steps apply. Turning a
mode off cancels its running request. Opening another comparison resets both
modes.

## First-release coverage

| Glassbox v1 provider                                           | Glassbox v2 coverage                                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local OpenAI-compatible server, including Ollama and LM Studio | The `glassbox-provider-local` executable supports loopback servers on macOS, Linux, and Windows. Configure the numeric loopback socket address with the `address` setting. The default is `127.0.0.1:11434`. |
| Apple Foundation Models                                        | The optional `plugins/ai/apple-foundation/provider.swift` adapter targets Apple Silicon and macOS 26 or later. It reports unavailable when the on-device model cannot run.                                   |

The local HTTP adapter uses the server’s Chat Completions and Models
endpoints under `/v1`. The address must be loopback and redirects are rejected.
The local model and the optional Apple adapter run independently. Retry and
fallback decisions belong to the analysis caller.

## Hot Sheet 2 AI-tool compatibility

Glassbox uses Hot Sheet 2’s installed-program detection and declarative model
choices for review analysis (`GB2-Z31YHP`). It bundles profiles for four
tools and makes its own one-shot review call to each (`GB2-M95XMG`):

| Tool        | Detected program | Review call                                                     | Models                                |
| ----------- | ---------------- | --------------------------------------------------------------- | ------------------------------------- |
| Claude Code | `claude`         | `claude --print` with a JSON schema                             | Declared                              |
| Codex CLI   | `codex`          | `codex exec` with `--output-schema` and `--output-last-message` | Declared                              |
| OpenCode    | `opencode`       | An Agent Client Protocol session (`opencode acp`)               | Listed by `opencode models`           |
| Antigravity | `agy`            | An Agent Client Protocol session (`agy acp`)                    | Listed by `agy models`, else declared |

Hot Sheet 2 drives Codex through its app server and Antigravity through
`agy --print`. Glassbox needs one answer per file, so it uses Codex's
documented structured output and the ACP server that both OpenCode and
Antigravity provide. Hot Sheet targets, terminal sessions and ticket
orchestration belong to Hot Sheet.

Every review call sends review data only:

- The tool works in an empty temporary directory.
- Codex runs `--ephemeral` under its read-only sandbox, ignoring your Codex
  config and rules.
- The ACP client declares no file or terminal capability and passes no MCP
  servers. It answers any other agent request with "method not found".
- The ACP call ends as rejected the moment the agent reports or asks to use
  a tool.
- OpenCode also receives an inline configuration that denies edits, shell
  commands and web fetches.
- An ACP session picks the model through its `model` session config option
  or, for older agents, `session/set_model`. A tool that offers neither
  cannot be used.

Antigravity's models come from `agy models` when the detected `agy` is the
native CLI at its documented install path (`~/.local/bin/agy`, or
`%LOCALAPPDATA%/agy/bin/agy.exe` on Windows) (`GB2-8N4SEA`). The IDE also
installs an `agy` launcher, which Glassbox never runs to list models. Only
aligned `id  label` rows count. The bundled default stays first while the CLI
still lists it, and bundled models keep their effort levels. Any other
launcher, a failed listing or unrecognized output falls back to the bundled
list.

In a signed-in smoke test, Antigravity's CLI listed effort-suffixed IDs while its
ACP session accepted the base ID and a separate `thought_level` option. The
model menu can therefore offer IDs the current session rejects. GB2-3K4EPD
tracks reconciling the two surfaces.

Install any of these tools on the host. Glassbox detects them with no launch
configuration, the same way Hot Sheet 2 does (`GB2-NH3MXH`). When nothing is
saved, Claude Code is the default provider if it is installed; otherwise the
first detected tool is. **AI Tools** lists every detected
provider's declared models as soon as it opens (`GB2-8KRRNE`). Each provider
keeps its own model, so changing the default or adding a backup never loses
another provider's choice (`GB2-PRF4V6`). Glassbox uses a provider's default
declared model when it has no explicit selection.

A model can declare **effort** levels, and each provider keeps its own Effort
beside its Model (`GB2-04KFSP`). Claude Code's Fable, Opus and Sonnet declare
low, medium, high, xhigh and max; Haiku declares none, so Effort is disabled
for it. Provider Default passes no level, so the tool uses its own. Choosing a
model that lacks the saved level clears it. Codex's models declare levels up to `ultra`, which Glassbox passes as
`--config model_reasoning_effort="<level>"`. Antigravity's declare low,
medium and high, which an ACP session applies through its `thought_level` or
`effort` option when it offers that level. Glassbox passes a Claude level as
`--effort <level>`, and only when the tool's profile declares
`effort_args = ["--effort", "{effort}"]` and the model lists that level. A
profile with any other effort form is invalid. An analysis cached without an
effort is reused while no level is chosen. The installed CLI uses its
own authentication and backend configuration. Starting an analysis submits
the text diff to that CLI.

AI Tools does not show where the provider runs (`GB2-2YX9T9`).

An operator can also set `GLASSBOX_AI_HOTSHEET_PLUGIN_DIRECTORY` to a directory
of Hot Sheet plugin folders containing `manifest.toml`. A compatible profile
declares an installed program, the `claude-channel` transport, the structured
call capability with `{prompt}`, `{schema}` and `{system_prompt}`, and model
IDs. Its Glassbox provider ID is `hotsheet-<id>`. It is listed when its program is installed.
The bundled tool wins over a directory profile with the same ID. An existing
Glassbox provider retains its registered ID when the sources overlap. The
shared Rust `discover_providers` API returns skipped and duplicate profile
diagnostics along with the resolved providers.

The shared adapter builds the one-shot command, sends the review prompt on
stdin, and reads the CLI’s JSON structured result. It uses a temporary working
directory and disables tools, MCP configuration inheritance, hooks, skills
and session persistence. It applies the same input and output size limit,
deadline, and direct subprocess cancellation as the JSON provider protocol.

## Discovery and invocation

The host chooses a provider directory and loads its regular JSON files. Each
manifest declares `version` (currently 1), `id`, `name`, and an absolute
`executable` path. Discovery is read-only, reports invalid manifests and
duplicate IDs, and never starts a process. A provider runs only after the
user selects it in AI Tools, opens AI Tools to list its models, or starts an analysis.
The subprocess runs with the host user’s OS permissions.

The host sends a UTF-8 JSON object to stdin and closes the stream. It contains
the protocol version, a provider-specific settings object, and a request
tagged with `method`. The methods are `list_models` and `generate`. A generation
request takes a model ID, system instruction and prompt. The subprocess writes
one JSON reply to stdout and exits. The reply echoes the version and uses a
tagged outcome for models, generated text or a failure code.

Stable failure codes are unavailable, authentication required, unknown model,
request rejected and backend failure. The host also reports errors for process
failure, invalid JSON, unsupported protocol versions, oversized messages and
timeout. Dropping the invocation future cancels the direct subprocess. The
host bounds requests and responses to 4 MiB, with a deadline set by the caller.
The local adapter also bounds its HTTP responses.

## Verification

`cargo test --locked -p glassbox-ai` runs registry and subprocess contract tests
against a local HTTP fixture, including discovery, generation, typed errors,
deadline and cancellation. The host HTTP suite also verifies detection, the default provider, model
selection and explicit submission with a synthetic Hot Sheet tool. To
exercise a real OpenAI-compatible engine,
start an engine with a model installed and run:

```sh
cargo test --locked -p glassbox-ai real_provider_smoke -- --ignored
```

With Xcode and an available Apple Intelligence model, the same test can use the
Apple executable:

```sh
swiftc -parse-as-library -target arm64-apple-macosx26.0 \
  plugins/ai/apple-foundation/provider.swift -o /tmp/glassbox-provider-apple
GLASSBOX_AI_SMOKE_EXECUTABLE=/tmp/glassbox-provider-apple \
  cargo test --locked -p glassbox-ai real_provider_smoke -- --ignored
```

## Optional review analysis

**AI Tools** lists every provider Glassbox finds, and choosing one is the
user's approval (`GB2-NH3MXH`). Glassbox looks for installed tools in the
inherited `PATH`. On macOS and Linux it also checks `~/.local/bin`,
`/opt/homebrew/bin` and `/usr/local/bin`, so a desktop app opened from Finder
or the Dock still finds them. `GLASSBOX_AI_TOOL_PATH` replaces that search
path; an empty value turns tool detection off.

Before a choice is saved, the default is `GLASSBOX_AI_PROVIDER` when set,
then Claude Code when installed, then the first provider found. A saved
Disabled stays disabled.

Set `GLASSBOX_AI_PROVIDER_DIRECTORY` to add providers from a manifest
directory. `GLASSBOX_AI_MODEL` can select a specific advertised model for the
launch provider. If omitted, the
first advertised model is used. An optional `GLASSBOX_AI_PROVIDER_SETTINGS`
JSON object supplies adapter options. For example, a local HTTP adapter can
use `{"address":"127.0.0.1:1234"}`.

Providers other than the launch provider use their default options. The
browser and Tauri settings can choose the default provider, add backups and
order them, select each provider's model, disable analysis, and choose topics
for Code Guidance. Settings reads and saves never invoke adapters. Opening AI
Tools calls each detected adapter's model listing, which sends no review data
(`GB2-8KRRNE`). Each adapter controls any onward transmission.

Backups appear in the order Glassbox tries them. **Add Backup Provider…**
offers the detected providers that are neither the default nor already a
backup; drag a backup, or press Alt+Shift+Up or Down on it, to move it, and
remove one from its **…** menu (`GB2-PRF4V6`). When no backup is chosen and
no other provider is detected, the Backup AI Providers section is hidden
(`GB2-F92J49`). Each backup runs with its own saved model. Settings saved before per-provider models kept one top-level
`model`; Glassbox reads it as the default provider's model.

If AI Tools offers only Disabled, Glassbox found no provider and asks you
to install Claude Code, Codex, OpenCode or Antigravity. If `GLASSBOX_AI_PROVIDER` names a provider that is not
found and nothing else is available, it asks you to check the provider
installation and launch settings.
An unreadable or invalid provider registry shows an AI Tools Error.
Disabling analysis with an available provider leaves that provider in the
selector. The Settings response reports these discovery states separately
from the saved selection (`GB2-VKSE5E`).

Choose a **Default Provider** and optionally select **Backup
Providers** in Settings (`GB2-RSB3JP`). Each selected backup displays its
execution priority, which follows the order of selection. Each backup uses its advertised first model. Starting a review
analysis authorizes the default and any selected backups to receive its
text diffs when needed. If the default times out, cannot be found, or
reports temporary unavailability, Glassbox tries the next selected backup.
The loopback adapter reports rate limiting and HTTP 502, 503, and 504 as
temporary unavailability. Claude Code also reports those statuses and HTTP
529 through its [final JSON result](https://code.claude.com/docs/en/agent-sdk/typescript#sdkresultmessage)
when the installed CLI exposes `api_error_status` (`GB2-P10SC5`).
Authentication and request errors do not trigger fallback. The retry
uses one provider for the same comparison, and a changed comparison makes
the in-flight result stale. Cached results belong to the provider that
generated them. Selecting Disabled clears the backups and disables analysis.

Send the active comparison source and `mode` (`risk`, `narrative`, or
`guidance`) to `POST /api/v1/review/analysis`. The response identifies the
analysis job. `GET /api/v1/review/analysis/{id}` reports progress and results,
and DELETE on the same path cancels an active job. The job distinguishes
unavailable providers, invalid responses, cancellation, and a comparison
changed during generation. If some files succeed, partial results keep the
valid findings and identify the failed paths. The host retries a malformed
structured response once. The Apple adapter uses the model’s native
structured generation for risk and guidance.

Risk scores cover security, correctness, error handling, maintainability,
architecture, and performance. The aggregate is the highest dimension.
Guidance returns a file overview and line-specific teaching steps.
Selected Code Guidance topics inform the guidance prompt and cache key.
Narrative analysis gives the reviewer an ordered file list with a rationale
for each step. Anchored notes cite only a valid line and side in the
analyzed diff. Relevant observations and teaching steps appear as AI
discussion notes and publish into the feedback bundle without removing
reviewer replies. A changed comparison invalidates an in-flight result.
Risk and guidance observations may include a `related_locations` array of
repository-relative `path` and one-based `line` objects. Numbered references
in the note use zero-based array indices. The host validates up to eight
locations per note and 64 per analysis, hashes the tracked Git-side text,
and caches the pinned revisions with the result. A location may add a `commit` (7 to 40 hexadecimal characters) to cite
that line in an earlier commit; the host keeps it only when the commit, file and line resolve, and following it opens
that commit in a new review (`HS2-B5K6GM`). See [source navigation](symbol-navigation.md).

Analysis passes only bounded text diff inputs to the selected provider.
Results identify omitted media, oversized changes, and files beyond the
job limit. The host reads the comparison again before publishing to catch
working-tree changes while inference was running. See the [latency baseline and reuse decision](benchmarks/2026-11-19-analysis-reuse.md).

## Exact-input reuse

The host caches complete results for matching comparison sources, files, revisions, analysis
mode, and resolved provider settings. Adapter changes and model changes
produce a fresh result. Set `GLASSBOX_AI_MODEL_REVISION` only when the
configured model has a known revision. With a revision, entries can
survive host restarts in `.glassbox2/analysis-cache`. Otherwise reuse is
limited to the host lifetime. Disk storage is capped at 64 MiB, separate
from saved review feedback.

Simultaneous identical requests can reuse the first completed result.
If the generating job is cancelled, another waiting job can generate
its own result. Each usable result still goes through the normal
revision and discussion publication checks.
