//! Readiness of the local diagram renderers (HS2-Q9TXER).
//!
//! The report reads the host's own environment and the file system and runs nothing: it says what the
//! renderer contract in `docs/content-plugins.md` needs and which parts are missing. Installing a tool and
//! trusting it stay with the person who starts the host.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::response::{IntoResponse, Response};
use glassbox_render_local::{Location, Tool};
use serde::Serialize;

use crate::diagrams::{BrowserRenderers, DiagramFormat};

const RENDERER: &str = "GLASSBOX_CONTENT_RENDERER";
const LOCAL_ADAPTER: &str = "glassbox-render-local";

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
    /// `ok`, `unset`, `relative` (not an absolute path) or `missing` (no such file).
    state: &'static str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    detected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

struct Environment {
    renderer: Option<OsString>,
    homebrew: bool,
    browser: BrowserRenderers,
    tools: Vec<(Tool, Location)>,
}

fn requirement(environment: &Environment, label: &'static str, tool: Tool) -> Requirement {
    let location = environment
        .tools
        .iter()
        .find_map(|(candidate, location)| (*candidate == tool).then_some(location));
    let (state, path, detected) = match location {
        Some(Location::Configured(path)) => ("ok", Some(path), false),
        Some(Location::Detected(path)) => ("ok", Some(path), true),
        Some(Location::Relative(path)) => ("relative", Some(path), false),
        Some(Location::Missing(path)) => ("missing", Some(path), false),
        Some(Location::Unset) | None => ("unset", None, false),
    };
    Requirement {
        label,
        variable: tool.variable(),
        state,
        detected,
        path: path.map(|path| path.to_string_lossy().into_owned()),
    }
}

fn readiness(environment: &Environment) -> Readiness {
    let renderer_path = environment
        .renderer
        .as_ref()
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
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
            variable: RENDERER,
            path: renderer_path.map(|path| path.to_string_lossy().into_owned()),
        },
        formats,
    }
}

fn is_local_adapter(path: &Path) -> bool {
    path.file_stem()
        .is_some_and(|stem| stem.to_string_lossy() == LOCAL_ADAPTER)
}

/// Re-reads the paths each call, so a tool installed after launch is noticed; the variables themselves are
/// those the host started with.
pub(crate) async fn report(browser: BrowserRenderers) -> Response {
    match tokio::task::spawn_blocking(move || {
        let environment = Environment {
            renderer: std::env::var_os(RENDERER),
            browser,
            homebrew: cfg!(target_os = "macos")
                && ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
                    .into_iter()
                    .any(|path| Path::new(path).is_file()),
            tools: Tool::ALL
                .into_iter()
                .map(|tool| (tool, tool.locate()))
                .collect(),
        };
        readiness(&environment)
    })
    .await
    {
        Ok(report) => Json(report).into_response(),
        Err(_) => axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn environment(renderer: Option<&Path>, tools: &[(&'static str, &Path)]) -> Environment {
        Environment {
            renderer: renderer.map(|path| path.as_os_str().to_owned()),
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
                    (tool, location)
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
        environment.tools = vec![(Tool::Graphviz, Location::Detected(dot.clone()))];
        let report = readiness(&environment);
        let graphviz = format(&report, "graphviz");
        assert_eq!(graphviz.state, "ready");
        assert!(graphviz.requirements[0].detected);
        assert_eq!(graphviz.requirements[0].path.as_deref(), dot.to_str());
        assert_eq!(format(&report, "mermaid").state, "needs_setup");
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
