//! Readiness of the local diagram renderers (HS2-Q9TXER) and the paths saved for them (GB2-8YY3TM).
//!
//! The report reads the host's own environment, the paths saved in Settings > Plugins and the file system,
//! and runs nothing: it says what the renderer contract in `docs/content-plugins.md` needs and which parts
//! are missing. An environment variable wins over a saved path, which wins over automatic detection.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::extract::Path as RoutePath;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use glassbox_render_local::{Location, Tool};
use glassbox_settings::SettingsStore;
use serde::{Deserialize, Serialize};

use crate::diagrams::{
    BrowserRenderers, DiagramFormat, RENDERER_KEY, RENDERER_VARIABLE, Renderers, saved_paths,
};

const LOCAL_ADAPTER: &str = "glassbox-render-local";

/// Where a path came from: `environment`, `settings`, `detected` (tools only) or `none`.
type Source = &'static str;

/// The readiness report plus whether this host can open a native file dialog (GB2-HY9XHM).
#[derive(Serialize)]
struct Report {
    #[serde(flatten)]
    readiness: Readiness,
    choose: bool,
}

#[derive(Serialize)]
struct Readiness {
    renderer: Renderer,
    formats: Vec<Format>,
}

#[derive(Serialize)]
struct Renderer {
    /// `not_configured`, `missing`, `local` (the bundled adapter) or `custom` (any other trusted executable).
    state: &'static str,
    variable: &'static str,
    key: &'static str,
    source: Source,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

#[derive(Serialize)]
struct Format {
    id: &'static str,
    name: &'static str,
    extensions: &'static [&'static str],
    /// `builtin`, `ready`, `needs_setup`, `unavailable` (no usable renderer) or `unchecked` (a custom renderer owns its tools).
    state: &'static str,
    requirements: Vec<Requirement>,
    install: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    install_command: Option<&'static str>,
}

#[derive(Serialize)]
struct Requirement {
    label: &'static str,
    variable: &'static str,
    key: &'static str,
    /// `ok`, `unset`, `relative` (not an absolute path) or `missing` (no such file).
    state: &'static str,
    source: Source,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

struct Environment {
    renderer: Option<(OsString, Source)>,
    homebrew: bool,
    browser: BrowserRenderers,
    tools: Vec<(Tool, Location, Source)>,
}

/// A tool's location by precedence: its variable, then a saved path, then known install locations.
fn locate(
    tool: Tool,
    environment: Option<&OsString>,
    saved: Option<&String>,
) -> (Location, Source) {
    if let Some(value) = environment {
        return (Location::from_setting(value), "environment");
    }
    if let Some(path) = saved {
        return (Location::from_setting(path.as_ref()), "settings");
    }
    match tool.detect() {
        Location::Unset => (Location::Unset, "none"),
        location => (location, "detected"),
    }
}

fn requirement(environment: &Environment, label: &'static str, tool: Tool) -> Requirement {
    let found = environment
        .tools
        .iter()
        .find_map(|(candidate, location, source)| {
            (*candidate == tool).then_some((location, *source))
        });
    let (location, source) = found.map_or((None, "none"), |(location, source)| {
        (Some(location), source)
    });
    let (state, path) = match location {
        Some(Location::Configured(path) | Location::Detected(path)) => ("ok", Some(path)),
        Some(Location::Relative(path)) => ("relative", Some(path)),
        Some(Location::Missing(path)) => ("missing", Some(path)),
        Some(Location::Unset) | None => ("unset", None),
    };
    Requirement {
        label,
        variable: tool.variable(),
        key: tool.id(),
        state,
        source,
        path: path.map(|path| path.to_string_lossy().into_owned()),
    }
}

fn readiness(environment: &Environment) -> Readiness {
    let (renderer_path, renderer_source) = match &environment.renderer {
        Some((value, source)) if !value.is_empty() => (Some(PathBuf::from(value)), *source),
        _ => (None, "none"),
    };
    let state = match &renderer_path {
        None => "not_configured",
        Some(path) if !path.is_absolute() || !path.is_file() => "missing",
        Some(path) if is_local_adapter(path) => "local",
        Some(_) => "custom",
    };
    let formats = [
        (
            DiagramFormat::Graphviz,
            "graphviz",
            "Graphviz",
            &[".dot", ".gv"][..],
            vec![("Graphviz dot executable", Tool::Graphviz)],
            "https://graphviz.org/download/",
            Some("brew install graphviz"),
        ),
        (
            DiagramFormat::Mermaid,
            "mermaid",
            "Mermaid",
            &[".mmd", ".mermaid"][..],
            vec![("Mermaid CLI executable", Tool::Mermaid)],
            "https://github.com/mermaid-js/mermaid-cli",
            Some("brew install mermaid-cli"),
        ),
        (
            DiagramFormat::Plantuml,
            "plantuml",
            "PlantUML",
            &[".puml", ".plantuml"][..],
            vec![
                ("Java executable", Tool::Java),
                ("PlantUML jar", Tool::PlantumlJar),
            ],
            "https://plantuml.com/starting",
            None,
        ),
    ]
    .into_iter()
    .map(
        |(format, id, name, extensions, needs, install, homebrew_command)| {
            let requirements: Vec<Requirement> = needs
                .into_iter()
                .map(|(label, tool)| requirement(environment, label, tool))
                .collect();
            let state = match state {
                _ if environment.browser.supports(format) => "builtin",
                "not_configured" | "missing" => "unavailable",
                "custom" => "unchecked",
                _ if requirements.iter().all(|need| need.state == "ok") => "ready",
                _ => "needs_setup",
            };
            Format {
                id,
                name,
                extensions,
                state,
                requirements: if matches!(state, "unchecked" | "unavailable" | "builtin") {
                    Vec::new()
                } else {
                    requirements
                },
                install,
                install_command: homebrew_command
                    .filter(|_| environment.homebrew && state != "builtin"),
            }
        },
    )
    .collect();
    Readiness {
        renderer: Renderer {
            state,
            variable: RENDERER_VARIABLE,
            key: RENDERER_KEY,
            source: renderer_source,
            path: renderer_path.map(|path| path.to_string_lossy().into_owned()),
        },
        formats,
    }
}

fn is_local_adapter(path: &Path) -> bool {
    path.file_stem()
        .is_some_and(|stem| stem.to_string_lossy() == LOCAL_ADAPTER)
}

/// Re-reads the saved paths and the file system each call, so a tool installed after launch is noticed; the
/// variables themselves are those the host started with.
pub(crate) async fn report(renderers: Renderers, choose: bool) -> Response {
    match tokio::task::spawn_blocking(move || {
        let saved = saved_paths();
        let variables = renderers.environment();
        let environment = Environment {
            renderer: variables
                .renderer
                .clone()
                .map(|value| (value, "environment"))
                .or_else(|| {
                    saved
                        .get(RENDERER_KEY)
                        .map(|path| (OsString::from(path), "settings"))
                }),
            browser: renderers.browser(&saved),
            homebrew: cfg!(target_os = "macos")
                && ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
                    .into_iter()
                    .any(|path| Path::new(path).is_file()),
            tools: Tool::ALL
                .into_iter()
                .map(|tool| {
                    let (location, source) =
                        locate(tool, variables.tool(tool), saved.get(tool.id()));
                    (tool, location, source)
                })
                .collect(),
        };
        Report {
            readiness: readiness(&environment),
            choose,
        }
    })
    .await
    {
        Ok(report) => Json(report).into_response(),
        Err(_) => axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct PathInput {
    path: Option<String>,
}

/// Validates a Settings > Plugins path before it is saved: a known key and an absolute path, or empty to clear.
fn validated(key: &str, path: Option<String>) -> Result<Option<String>, &'static str> {
    if key != RENDERER_KEY && Tool::from_id(key).is_none() {
        return Err("Unknown plugin path.");
    }
    match path.map(|path| path.trim().to_owned()) {
        None => Ok(None),
        Some(path) if path.is_empty() => Ok(None),
        Some(path) if Path::new(&path).is_absolute() => Ok(Some(path)),
        Some(_) => Err("Enter an absolute path."),
    }
}

/// Saves or clears one path in Settings > Plugins (GB2-8YY3TM).
pub(crate) async fn save_path(
    RoutePath(key): RoutePath<String>,
    Json(input): Json<PathInput>,
) -> Response {
    let path = match validated(&key, input.path) {
        Ok(path) => path,
        Err(message) => return (StatusCode::BAD_REQUEST, message).into_response(),
    };
    match tokio::task::spawn_blocking(move || {
        SettingsStore::for_current_user()?.set_plugin_path(&key, path.as_deref())
    })
    .await
    {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(error)) => (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// The native dialog's title for one Settings > Plugins path.
fn chooser_title(key: &str) -> Option<&'static str> {
    Some(match key {
        RENDERER_KEY => "Choose the Diagram Renderer",
        _ => match Tool::from_id(key)? {
            Tool::Graphviz => "Choose the Graphviz dot Executable",
            Tool::Mermaid => "Choose the Mermaid CLI Executable",
            Tool::Java => "Choose the Java Executable",
            Tool::PlantumlJar => "Choose the PlantUML Jar",
        },
    })
}

#[derive(Serialize)]
struct Chosen {
    path: String,
}

async fn choose_file(
    chooser: Option<crate::FileChooser>,
    title: Option<&'static str>,
) -> Result<Option<PathBuf>, Response> {
    let Some(chooser) = chooser else {
        return Err((
            StatusCode::NOT_FOUND,
            "Choosing a file needs the Glassbox desktop app.",
        )
            .into_response());
    };
    let Some(title) = title else {
        return Err((StatusCode::BAD_REQUEST, "Unknown plugin path.").into_response());
    };
    tokio::task::spawn_blocking(move || chooser(title))
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// Select an existing executable for a draft registration. Submission uses the registry endpoint.
pub(crate) async fn choose_registry_path(chooser: Option<crate::FileChooser>) -> Response {
    match choose_file(chooser, Some("Choose the Renderer Executable")).await {
        Ok(None) => StatusCode::NO_CONTENT.into_response(),
        Ok(Some(path)) if path.is_absolute() && path.is_file() => {
            match path.into_os_string().into_string() {
                Ok(path) => Json(Chosen { path }).into_response(),
                Err(_) => (
                    StatusCode::BAD_REQUEST,
                    "The executable path must be valid text.",
                )
                    .into_response(),
            }
        }
        Ok(Some(_)) => (
            StatusCode::BAD_REQUEST,
            "Choose an existing executable file.",
        )
            .into_response(),
        Err(response) => response,
    }
}

/// Opens the embedder's file dialog for one path and saves the choice (GB2-HY9XHM). `204` means the person
/// cancelled; a host without a dialog, such as a plain browser host, answers `404`.
pub(crate) async fn choose_path(key: String, chooser: Option<crate::FileChooser>) -> Response {
    let chosen = match choose_file(chooser, chooser_title(&key)).await {
        Ok(chosen) => chosen,
        Err(response) => return response,
    };
    let Some(path) = chosen.map(|path| path.to_string_lossy().into_owned()) else {
        return StatusCode::NO_CONTENT.into_response();
    };
    let path = match validated(&key, Some(path)) {
        Ok(Some(path)) => path,
        Ok(None) => return StatusCode::NO_CONTENT.into_response(),
        Err(message) => return (StatusCode::BAD_REQUEST, message).into_response(),
    };
    let saved = path.clone();
    match tokio::task::spawn_blocking(move || {
        SettingsStore::for_current_user()?.set_plugin_path(&key, Some(&saved))
    })
    .await
    {
        Ok(Ok(())) => Json(Chosen { path }).into_response(),
        Ok(Err(error)) => (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn registered_renderer_chooser_returns_only_a_valid_draft() {
        use axum::body::to_bytes;
        use std::sync::Arc;

        let sandbox = tempfile::tempdir().unwrap();
        let executable = sandbox.path().join("synthetic-renderer");
        std::fs::write(&executable, b"synthetic chooser fixture").unwrap();
        let selected = executable.clone();
        let response = choose_registry_path(Some(Arc::new(move |title| {
            assert_eq!(title, "Choose the Renderer Executable");
            Some(selected.clone())
        })))
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["path"], executable.to_str().unwrap());

        let directory = sandbox.path().to_owned();
        assert_eq!(
            choose_registry_path(Some(Arc::new(move |_| Some(directory.clone()))))
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            choose_registry_path(Some(Arc::new(|_| None)))
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            choose_registry_path(None).await.status(),
            StatusCode::NOT_FOUND
        );
    }

    fn environment(renderer: Option<&Path>, tools: &[(&'static str, &Path)]) -> Environment {
        Environment {
            renderer: renderer.map(|path| (path.as_os_str().to_owned(), "environment")),
            homebrew: false,
            browser: BrowserRenderers::default(),
            tools: Tool::ALL
                .into_iter()
                .map(|tool| {
                    let location = tools
                        .iter()
                        .find(|(variable, _)| *variable == tool.variable())
                        .map_or(Location::Unset, |(_, path)| {
                            Location::from_setting(path.as_os_str())
                        });
                    let source = if location == Location::Unset {
                        "none"
                    } else {
                        "environment"
                    };
                    (tool, location, source)
                })
                .collect(),
        }
    }

    fn format<'a>(report: &'a Readiness, id: &str) -> &'a Format {
        report
            .formats
            .iter()
            .find(|format| format.id == id)
            .unwrap()
    }

    fn file(directory: &Path, name: &str) -> PathBuf {
        let path = directory.join(name);
        std::fs::write(&path, b"x").unwrap();
        path
    }

    #[test]
    fn detected_tools_make_the_shared_local_adapter_ready_and_name_the_source() {
        let scratch = tempfile::tempdir().unwrap();
        let adapter = file(scratch.path(), LOCAL_ADAPTER);
        let dot = file(scratch.path(), "dot");
        let mut environment = environment(Some(&adapter), &[]);
        environment.tools = vec![(Tool::Graphviz, Location::Detected(dot.clone()), "detected")];
        let report = readiness(&environment);
        let graphviz = format(&report, "graphviz");
        assert_eq!(graphviz.state, "ready");
        assert_eq!(graphviz.requirements[0].source, "detected");
        assert_eq!(graphviz.requirements[0].path.as_deref(), dot.to_str());
        assert_eq!(format(&report, "mermaid").state, "needs_setup");
    }

    #[test]
    fn gb2_8yy3tm_a_variable_wins_over_a_saved_path_which_wins_over_detection() {
        let scratch = tempfile::tempdir().unwrap();
        let variable = file(scratch.path(), "java-from-variable");
        let saved = file(scratch.path(), "java-from-settings");
        let saved = saved.to_string_lossy().into_owned();
        let (location, source) = locate(
            Tool::Java,
            Some(&variable.clone().into_os_string()),
            Some(&saved),
        );
        assert_eq!(
            (location, source),
            (Location::Configured(variable), "environment")
        );
        let (location, source) = locate(Tool::Java, None, Some(&saved));
        assert_eq!(
            (location, source),
            (Location::Configured(PathBuf::from(&saved)), "settings")
        );
        let missing = scratch.path().join("absent").to_string_lossy().into_owned();
        assert_eq!(
            locate(Tool::Java, None, Some(&missing)).0,
            Location::Missing(PathBuf::from(&missing))
        );
        let (_, source) = locate(Tool::PlantumlJar, None, None);
        assert!(matches!(source, "detected" | "none"), "{source}");
    }

    #[test]
    fn gb2_8yy3tm_the_renderer_reports_where_its_path_came_from() {
        let scratch = tempfile::tempdir().unwrap();
        let adapter = file(scratch.path(), LOCAL_ADAPTER);
        let mut environment = environment(None, &[]);
        assert_eq!(readiness(&environment).renderer.source, "none");
        environment.renderer = Some((adapter.clone().into_os_string(), "settings"));
        let report = readiness(&environment);
        assert_eq!(
            (report.renderer.state, report.renderer.source),
            ("local", "settings")
        );
        assert_eq!(report.renderer.key, "renderer");
        assert_eq!(report.renderer.path.as_deref(), adapter.to_str());
    }

    #[test]
    fn gb2_8yy3tm_saved_paths_must_be_absolute_for_a_known_key() {
        let absolute = std::env::temp_dir()
            .join("render")
            .to_string_lossy()
            .into_owned();
        assert_eq!(
            validated("renderer", Some(absolute.clone())),
            Ok(Some(absolute.clone()))
        );
        assert_eq!(
            validated("java", Some(format!("  {absolute}  "))),
            Ok(Some(absolute))
        );
        assert_eq!(validated("plantuml_jar", Some(String::new())), Ok(None));
        assert_eq!(validated("graphviz", None), Ok(None));
        assert_eq!(
            validated("mermaid", Some("bin/mmdc".into())),
            Err("Enter an absolute path.")
        );
        assert_eq!(
            validated("GLASSBOX_JAVA_EXECUTABLE", None),
            Err("Unknown plugin path.")
        );
    }

    #[test]
    fn homebrew_commands_are_available_only_for_detected_homebrew() {
        let mut environment = environment(None, &[]);
        let without_homebrew = readiness(&environment);
        assert!(
            without_homebrew
                .formats
                .iter()
                .all(|format| format.install_command.is_none())
        );

        environment.homebrew = true;
        let with_homebrew = readiness(&environment);
        assert_eq!(
            format(&with_homebrew, "graphviz").install_command,
            Some("brew install graphviz")
        );
        assert_eq!(
            format(&with_homebrew, "mermaid").install_command,
            Some("brew install mermaid-cli")
        );
        assert_eq!(format(&with_homebrew, "plantuml").install_command, None);
    }

    #[test]
    fn without_a_renderer_every_format_is_unavailable_and_says_which_variable_to_set() {
        let report = readiness(&environment(None, &[]));
        assert_eq!(report.renderer.state, "not_configured");
        assert_eq!(report.renderer.variable, "GLASSBOX_CONTENT_RENDERER");
        assert!(
            report
                .formats
                .iter()
                .all(|format| format.state == "unavailable")
        );
        assert_eq!(report.formats.len(), 3);
    }

    #[test]
    fn built_in_worker_renderers_need_no_external_tools() {
        let mut config = environment(None, &[]);
        config.browser = BrowserRenderers {
            graphviz: true,
            mermaid: true,
        };
        config.homebrew = true;
        let statuses = readiness(&config);
        let mermaid = format(&statuses, "mermaid");
        assert_eq!(mermaid.state, "builtin");
        assert!(mermaid.requirements.is_empty());
        assert_eq!(mermaid.install_command, None);
        assert_eq!(format(&statuses, "graphviz").state, "builtin");
        assert_eq!(format(&statuses, "plantuml").state, "unavailable");
    }

    #[test]
    fn a_renderer_path_that_is_not_a_file_is_missing() {
        let scratch = tempfile::tempdir().unwrap();
        let absent = scratch.path().join(LOCAL_ADAPTER);
        assert_eq!(
            readiness(&environment(Some(&absent), &[])).renderer.state,
            "missing"
        );
        assert_eq!(
            readiness(&environment(Some(Path::new("relative/renderer")), &[]))
                .renderer
                .state,
            "missing"
        );
        assert_eq!(
            readiness(&environment(Some(scratch.path()), &[]))
                .renderer
                .state,
            "missing"
        );
    }

    #[test]
    fn the_local_adapter_reports_each_format_by_its_tools() {
        let scratch = tempfile::tempdir().unwrap();
        let adapter = file(scratch.path(), LOCAL_ADAPTER);
        let dot = file(scratch.path(), "dot");
        let java = file(scratch.path(), "java");
        let jar = scratch.path().join("plantuml.jar");
        let report = readiness(&environment(
            Some(&adapter),
            &[
                ("GLASSBOX_GRAPHVIZ_EXECUTABLE", &dot),
                ("GLASSBOX_JAVA_EXECUTABLE", &java),
                ("GLASSBOX_PLANTUML_JAR", &jar),
            ],
        ));
        assert_eq!(report.renderer.state, "local");
        assert_eq!(format(&report, "graphviz").state, "ready");
        assert_eq!(format(&report, "graphviz").requirements[0].state, "ok");
        // Mermaid has no variable; PlantUML has Java but its jar does not exist yet.
        assert_eq!(format(&report, "mermaid").state, "needs_setup");
        assert_eq!(format(&report, "mermaid").requirements[0].state, "unset");
        assert_eq!(
            format(&report, "mermaid").requirements[0].variable,
            "GLASSBOX_MERMAID_EXECUTABLE"
        );
        let plantuml = format(&report, "plantuml");
        assert_eq!(plantuml.state, "needs_setup");
        assert_eq!(
            plantuml
                .requirements
                .iter()
                .map(|need| need.state)
                .collect::<Vec<_>>(),
            ["ok", "missing"]
        );
        assert!(
            plantuml.requirements[1]
                .path
                .as_deref()
                .is_some_and(|path| path.ends_with("plantuml.jar"))
        );

        // Installing the jar after launch is noticed by the next report.
        file(scratch.path(), "plantuml.jar");
        let again = readiness(&environment(
            Some(&adapter),
            &[
                ("GLASSBOX_GRAPHVIZ_EXECUTABLE", &dot),
                ("GLASSBOX_JAVA_EXECUTABLE", &java),
                ("GLASSBOX_PLANTUML_JAR", &jar),
            ],
        ));
        assert_eq!(format(&again, "plantuml").state, "ready");
    }

    #[test]
    fn a_relative_tool_path_is_refused_like_the_adapter_refuses_it() {
        let scratch = tempfile::tempdir().unwrap();
        let adapter = file(scratch.path(), LOCAL_ADAPTER);
        let report = readiness(&environment(
            Some(&adapter),
            &[("GLASSBOX_GRAPHVIZ_EXECUTABLE", Path::new("dot"))],
        ));
        let need = &format(&report, "graphviz").requirements[0];
        assert_eq!(
            (need.state, need.path.as_deref()),
            ("relative", Some("dot"))
        );
        assert_eq!(format(&report, "graphviz").state, "needs_setup");
    }

    #[test]
    fn a_custom_renderer_owns_its_tools_so_formats_are_unchecked() {
        let scratch = tempfile::tempdir().unwrap();
        let custom = file(scratch.path(), "my-renderer");
        let report = readiness(&environment(Some(&custom), &[]));
        assert_eq!(report.renderer.state, "custom");
        assert!(
            report
                .formats
                .iter()
                .all(|format| format.state == "unchecked" && format.requirements.is_empty())
        );
    }
}
