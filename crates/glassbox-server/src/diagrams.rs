//! Diagram sources and preview rendering for the local host.

use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use glassbox_model::{DifftoolInput, feedback::FeedbackId};
use glassbox_render_local::Tool;
use glassbox_settings::{PluginPaths, SettingsStore};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::discussion::Discussion;
use crate::review_files::{self, SelectedFile};

const PROTOCOL_VERSION: u32 = 1;
pub(crate) const MAX_SOURCE_BYTES: usize = 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const RENDER_TIMEOUT: Duration = Duration::from_secs(10);
pub(crate) const RENDERER_VARIABLE: &str = "GLASSBOX_CONTENT_RENDERER";
/// The Settings key for the renderer path; tools use `Tool::id` (GB2-8YY3TM).
pub(crate) const RENDERER_KEY: &str = "renderer";

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum DiagramFormat {
    Graphviz,
    Mermaid,
    Plantuml,
}

impl DiagramFormat {
    pub(crate) fn for_path(path: &Path) -> Option<Self> {
        match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "dot" | "gv" => Some(Self::Graphviz),
            "mmd" | "mermaid" => Some(Self::Mermaid),
            "puml" | "plantuml" => Some(Self::Plantuml),
            _ => None,
        }
    }
}

/// An external renderer and the saved tool paths it receives as variables (GB2-8YY3TM).
#[derive(Clone)]
struct Renderer {
    program: PathBuf,
    tools: Vec<(&'static str, String)>,
}

/// The renderer configuration the host started with. Paths saved in Settings > Plugins fill in
/// what the environment leaves unset, re-read on each use so a saved change needs no restart.
#[derive(Clone)]
pub(crate) struct Renderers {
    assets: bool,
    environment: Environment,
}

/// Non-empty renderer variables captured at start.
#[derive(Clone, Default)]
pub(crate) struct Environment {
    pub(crate) renderer: Option<OsString>,
    pub(crate) tools: Vec<(Tool, OsString)>,
}

impl Environment {
    pub(crate) fn capture() -> Self {
        Self {
            renderer: setting(RENDERER_VARIABLE),
            tools: Tool::ALL
                .into_iter()
                .filter_map(|tool| setting(tool.variable()).map(|value| (tool, value)))
                .collect(),
        }
    }

    pub(crate) fn tool(&self, tool: Tool) -> Option<&OsString> {
        self.tools
            .iter()
            .find_map(|(candidate, value)| (*candidate == tool).then_some(value))
    }
}

/// Paths saved in Settings > Plugins; an unreadable settings file counts as none saved.
pub(crate) fn saved_paths() -> PluginPaths {
    SettingsStore::for_current_user()
        .and_then(|store| store.load_plugin_paths())
        .unwrap_or_default()
}

#[derive(Clone, Copy, Default)]
pub(crate) struct BrowserRenderers {
    pub(crate) graphviz: bool,
    pub(crate) mermaid: bool,
}

impl BrowserRenderers {
    pub(crate) fn supports(self, format: DiagramFormat) -> bool {
        match format {
            DiagramFormat::Graphviz => self.graphviz,
            DiagramFormat::Mermaid => self.mermaid,
            DiagramFormat::Plantuml => false,
        }
    }
}

enum PreviewRenderer {
    External(Renderer),
    Browser,
}

fn setting(name: &str) -> Option<OsString> {
    std::env::var_os(name).filter(|value| !value.is_empty())
}

impl Renderers {
    pub(crate) fn from_environment(assets: bool) -> Self {
        Self {
            assets,
            environment: Environment::capture(),
        }
    }

    pub(crate) fn environment(&self) -> &Environment {
        &self.environment
    }

    /// The environment's renderer wins; otherwise the saved one. Either must be absolute.
    fn external(&self, saved: &PluginPaths) -> Option<Renderer> {
        let program = self
            .environment
            .renderer
            .clone()
            .or_else(|| saved.get(RENDERER_KEY).map(OsString::from))
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())?;
        let tools = Tool::ALL
            .into_iter()
            .filter(|tool| self.environment.tool(*tool).is_none())
            .filter_map(|tool| {
                saved
                    .get(tool.id())
                    .map(|path| (tool.variable(), path.clone()))
            })
            .collect();
        Some(Renderer { program, tools })
    }

    /// Which formats the built-in Worker renders now. Any configured renderer, usable or not,
    /// replaces the built-in previews, as does an explicit tool variable.
    pub(crate) fn browser(&self, saved: &PluginPaths) -> BrowserRenderers {
        let configured = self.environment.renderer.is_some() || saved.contains_key(RENDERER_KEY);
        BrowserRenderers {
            graphviz: self.assets && !configured && self.environment.tool(Tool::Graphviz).is_none(),
            mermaid: self.assets && !configured && self.environment.tool(Tool::Mermaid).is_none(),
        }
    }

    pub(crate) fn can_preview(&self, path: &Path) -> bool {
        DiagramFormat::for_path(path).is_some_and(|format| self.for_format(format).is_some())
    }

    fn for_format(&self, format: DiagramFormat) -> Option<PreviewRenderer> {
        let saved = saved_paths();
        let browser = self.browser(&saved);
        self.external(&saved)
            .map(PreviewRenderer::External)
            .or_else(|| browser.supports(format).then_some(PreviewRenderer::Browser))
    }
}

pub(crate) struct DiagramSources {
    pub(crate) before: Option<Vec<u8>>,
    pub(crate) after: Option<Vec<u8>>,
}

#[derive(Serialize)]
struct Request<'a> {
    version: u32,
    format: DiagramFormat,
    source: &'a str,
}

#[derive(Deserialize)]
struct Reply {
    version: u32,
    outcome: Outcome,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Outcome {
    Rendered { svg: String },
    Unavailable,
}

impl Renderer {
    async fn render(&self, format: DiagramFormat, source: Vec<u8>) -> Option<String> {
        if source.len() > MAX_SOURCE_BYTES {
            return None;
        }
        let source = std::str::from_utf8(&source).ok()?;
        let request = serde_json::to_vec(&Request {
            version: PROTOCOL_VERSION,
            format,
            source,
        })
        .ok()?;
        let renderer = self.clone();
        // The adapter owns its child tree and needs time to reap it when the client leaves.
        let reply = tokio::spawn(async move {
            tokio::time::timeout(RENDER_TIMEOUT, renderer.exchange(&request)).await
        })
        .await
        .ok()?
        .ok()?
        .ok()?;
        match (reply.version, reply.outcome) {
            (PROTOCOL_VERSION, Outcome::Rendered { svg }) if svg.contains("<svg") => Some(svg),
            _ => None,
        }
    }

    async fn exchange(&self, request: &[u8]) -> io::Result<Reply> {
        let mut child = Command::new(&self.program)
            .envs(self.tools.iter().map(|(variable, path)| (*variable, path)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let mut stdin = child.stdin.take().expect("piped renderer stdin");
        let mut stdout = child
            .stdout
            .take()
            .expect("piped renderer stdout")
            .take(MAX_RESPONSE_BYTES as u64 + 1);
        let mut output = Vec::new();
        tokio::try_join!(
            async move {
                stdin.write_all(request).await?;
                stdin.shutdown().await
            },
            stdout.read_to_end(&mut output),
        )?;
        if output.len() > MAX_RESPONSE_BYTES {
            return Err(io::Error::other(
                "The renderer returned an oversized response",
            ));
        }
        if !child.wait().await?.success() {
            return Err(io::Error::other("The renderer exited unsuccessfully"));
        }
        serde_json::from_slice(&output).map_err(io::Error::other)
    }
}

#[derive(Serialize)]
struct ComparisonSides {
    before: Option<String>,
    after: Option<String>,
}

#[derive(Serialize)]
struct BrowserComparison {
    format: DiagramFormat,
    sources: ComparisonSides,
}

fn browser_source(source: Option<Vec<u8>>) -> Result<Option<String>, ()> {
    source
        .map(|bytes| {
            if bytes.len() > MAX_SOURCE_BYTES {
                return Err(());
            }
            String::from_utf8(bytes).map_err(|_| ())
        })
        .transpose()
}

#[derive(Deserialize)]
pub(crate) struct ComparisonInput {
    #[serde(flatten)]
    selection: SelectedFile,
    revision: String,
}

#[derive(Deserialize)]
pub(crate) struct ArtifactInput {
    selection: crate::discussion::DiscussionSelection,
    thread: FeedbackId,
    attachment: FeedbackId,
}

#[derive(Serialize)]
struct ArtifactPreview {
    source: String,
    svg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    builtin: Option<DiagramFormat>,
}

pub(crate) async fn artifact(
    renderers: Renderers,
    discussion: Discussion,
    input: ArtifactInput,
) -> Response {
    let result = tokio::task::spawn_blocking(move || {
        discussion.diagram_attachment(&input.selection, input.thread, input.attachment)
    })
    .await;
    let (format, bytes) = match result {
        Ok(Ok(Some(artifact))) => artifact,
        Ok(Ok(None)) => return StatusCode::NOT_FOUND.into_response(),
        Ok(Err((status, message))) => return (status, message).into_response(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let Ok(source) = String::from_utf8(bytes) else {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            "The diagram is not UTF-8.",
        )
            .into_response();
    };
    let renderer = renderers.for_format(format);
    let builtin = matches!(renderer, Some(PreviewRenderer::Browser)).then_some(format);
    let svg = match renderer {
        Some(PreviewRenderer::External(renderer)) => {
            renderer.render(format, source.as_bytes().to_vec()).await
        }
        _ => None,
    };
    Json(ArtifactPreview {
        source,
        svg,
        builtin,
    })
    .into_response()
}

pub(crate) async fn comparison(
    renderers: Renderers,
    input: ComparisonInput,
    difftool: Option<DifftoolInput>,
) -> Response {
    let file = input.selection;
    let Some(format) = DiagramFormat::for_path(Path::new(&file.path)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(renderer) = renderers.for_format(format) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let sources = tokio::task::spawn_blocking(move || {
        let comparison = review_files::load(file.source, difftool)?;
        review_files::validate_selection(&comparison, file.index, &file.path)?;
        let sources = comparison.diagram_sources(file.index)?;
        let hunks = glassbox_comparison::compare_text_bytes(
            sources.before.as_deref().unwrap_or_default(),
            sources.after.as_deref().unwrap_or_default(),
        )?;
        Ok::<_, io::Error>((sources, review_files::text_revision(&hunks)?))
    })
    .await;
    let sources = match sources {
        Ok(Ok((sides, revision))) if revision == input.revision => sides,
        Ok(Ok(_)) => {
            return (
                StatusCode::CONFLICT,
                "The diagram source has changed. Reopen the file.",
            )
                .into_response();
        }
        Ok(Err(error)) => return (StatusCode::BAD_REQUEST, error.to_string()).into_response(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    match renderer {
        PreviewRenderer::External(renderer) => {
            let render = |source| async {
                match source {
                    Some(source) => renderer.render(format, source).await.map(Some).ok_or(()),
                    None => Ok(None),
                }
            };
            match tokio::try_join!(render(sources.before), render(sources.after)) {
                Ok((before, after)) => Json(ComparisonSides { before, after }).into_response(),
                Err(()) => unavailable(),
            }
        }
        PreviewRenderer::Browser => match (
            browser_source(sources.before),
            browser_source(sources.after),
        ) {
            (Ok(before), Ok(after)) => Json(BrowserComparison {
                format,
                sources: ComparisonSides { before, after },
            })
            .into_response(),
            _ => unavailable(),
        },
    }
}

fn unavailable() -> Response {
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        "The renderer could not preview this comparison.",
    )
        .into_response()
}
