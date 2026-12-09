//! Shared location checks for renderer readiness and the local adapter.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Tool {
    Graphviz,
    Mermaid,
    Java,
    PlantumlJar,
}

impl Tool {
    pub const ALL: [Self; 4] = [Self::Graphviz, Self::Mermaid, Self::Java, Self::PlantumlJar];

    pub fn variable(self) -> &'static str {
        match self {
            Self::Graphviz => "GLASSBOX_GRAPHVIZ_EXECUTABLE",
            Self::Mermaid => "GLASSBOX_MERMAID_EXECUTABLE",
            Self::Java => "GLASSBOX_JAVA_EXECUTABLE",
            Self::PlantumlJar => "GLASSBOX_PLANTUML_JAR",
        }
    }

    /// The key a path for this tool is saved under in Settings > Plugins (GB2-8YY3TM).
    pub fn id(self) -> &'static str {
        match self {
            Self::Graphviz => "graphviz",
            Self::Mermaid => "mermaid",
            Self::Java => "java",
            Self::PlantumlJar => "plantuml_jar",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|tool| tool.id() == id)
    }

    /// Known installation locations only, ignoring any explicit setting.
    pub fn detect(self) -> Location {
        self.probe(None, || self.install_locations())
    }

    pub fn locate(self) -> Location {
        self.probe(std::env::var_os(self.variable()).as_deref(), || {
            self.install_locations()
        })
    }

    fn probe(self, explicit: Option<&OsStr>, locations: impl FnOnce() -> Vec<PathBuf>) -> Location {
        if let Some(explicit) = explicit {
            return Location::from_setting(explicit);
        }
        locations()
            .into_iter()
            .find(|path| {
                path.is_absolute()
                    && if self == Self::PlantumlJar {
                        path.is_file()
                    } else {
                        is_executable(path)
                    }
            })
            .map_or(Location::Unset, Location::Detected)
    }

    fn install_locations(self) -> Vec<PathBuf> {
        if self == Self::Java {
            let executable = if cfg!(windows) {
                "bin/java.exe"
            } else {
                "bin/java"
            };
            if let Some(path) = environment_path("JAVA_HOME", executable) {
                return vec![path];
            }
        }
        self.platform_locations()
    }

    #[cfg(target_os = "macos")]
    fn platform_locations(self) -> Vec<PathBuf> {
        let relative = match self {
            Self::Graphviz => "bin/dot",
            Self::Mermaid => "bin/mmdc",
            Self::Java => "opt/openjdk/bin/java",
            Self::PlantumlJar => "opt/plantuml/libexec/plantuml.jar",
        };
        ["/opt/homebrew", "/usr/local"]
            .iter()
            .map(|prefix| Path::new(prefix).join(relative))
            .collect()
    }

    #[cfg(target_os = "linux")]
    fn platform_locations(self) -> Vec<PathBuf> {
        match self {
            Self::Graphviz => ["/usr/local/bin/dot", "/usr/bin/dot"],
            Self::Mermaid => ["/usr/local/bin/mmdc", "/usr/bin/mmdc"],
            Self::Java => ["/usr/local/bin/java", "/usr/bin/java"],
            Self::PlantumlJar => [
                "/usr/share/plantuml/plantuml.jar",
                "/usr/share/java/plantuml.jar",
            ],
        }
        .into_iter()
        .map(PathBuf::from)
        .collect()
    }

    #[cfg(windows)]
    fn platform_locations(self) -> Vec<PathBuf> {
        match self {
            Self::Graphviz => ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
                .into_iter()
                .filter_map(|root| environment_path(root, "Graphviz/bin/dot.exe"))
                .collect(),
            Self::Mermaid => environment_path("APPDATA", "npm/mmdc.cmd")
                .into_iter()
                .collect(),
            Self::PlantumlJar => environment_path("ProgramFiles", "PlantUML/plantuml.jar")
                .into_iter()
                .collect(),
            Self::Java => Vec::new(),
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    fn platform_locations(self) -> Vec<PathBuf> {
        Vec::new()
    }
}

fn environment_path(variable: &str, relative: &str) -> Option<PathBuf> {
    let root = PathBuf::from(std::env::var_os(variable)?);
    root.is_absolute().then(|| join_relative(root, relative))
}

/// Joins `/`-separated components one at a time, so the path uses the platform's own separator (GB2-8YY3TM).
fn join_relative(root: PathBuf, relative: &str) -> PathBuf {
    relative.split('/').fold(root, |path, part| path.join(part))
}

fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

#[derive(Debug, Eq, PartialEq)]
pub enum Location {
    Configured(PathBuf),
    Detected(PathBuf),
    Unset,
    Relative(PathBuf),
    Missing(PathBuf),
}

impl Location {
    pub fn from_setting(value: &OsStr) -> Self {
        let path = PathBuf::from(value);
        if value.is_empty() {
            Self::Unset
        } else if !path.is_absolute() {
            Self::Relative(path)
        } else if path.is_file() {
            Self::Configured(path)
        } else {
            Self::Missing(path)
        }
    }

    pub fn usable(self) -> Option<PathBuf> {
        match self {
            Self::Configured(path) | Self::Detected(path) => Some(path),
            Self::Unset | Self::Relative(_) | Self::Missing(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gb2_8yy3tm_install_paths_use_the_platform_separator() {
        let root = std::env::temp_dir();
        let expected = root.join("bin").join("java.exe");
        assert_eq!(join_relative(root, "bin/java.exe"), expected);
        assert!(
            !expected
                .to_string_lossy()
                .contains(if cfg!(windows) { '/' } else { '\\' })
        );
    }

    #[test]
    fn gb2_8yy3tm_tool_ids_round_trip_and_are_distinct() {
        for tool in Tool::ALL {
            assert_eq!(Tool::from_id(tool.id()), Some(tool));
        }
        assert_eq!(Tool::from_id("renderer"), None);
        assert_eq!(Tool::from_id("PLANTUML_JAR"), None);
    }

    #[test]
    fn discovery_uses_the_first_usable_absolute_candidate_without_using_path() {
        let scratch = tempfile::tempdir().unwrap();
        let first = scratch.path().join("first.jar");
        let second = scratch.path().join("second.jar");
        std::fs::write(&first, b"one").unwrap();
        std::fs::write(&second, b"two").unwrap();
        assert_eq!(
            Tool::PlantumlJar.probe(None, || vec![
                PathBuf::from("relative.jar"),
                scratch.path().to_owned(),
                first.clone(),
                second,
            ]),
            Location::Detected(first)
        );
        assert_eq!(Tool::PlantumlJar.probe(None, Vec::new), Location::Unset);
    }

    #[test]
    fn explicit_locations_keep_precedence_even_when_empty_or_invalid() {
        let scratch = tempfile::tempdir().unwrap();
        let configured = scratch.path().join("custom");
        std::fs::write(&configured, b"tool").unwrap();
        let missing = scratch.path().join("missing");
        for (value, expected) in [
            (
                configured.as_os_str(),
                Location::Configured(configured.clone()),
            ),
            (
                OsStr::new("relative"),
                Location::Relative("relative".into()),
            ),
            (missing.as_os_str(), Location::Missing(missing.clone())),
            (OsStr::new(""), Location::Unset),
        ] {
            assert_eq!(
                Tool::Graphviz.probe(Some(value), || panic!("explicit setting must win")),
                expected
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn detected_programs_need_execute_permission() {
        use std::os::unix::fs::PermissionsExt;

        let scratch = tempfile::tempdir().unwrap();
        let program = scratch.path().join("dot");
        std::fs::write(&program, b"fixture").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(
            Tool::Graphviz.probe(None, || vec![program.clone()]),
            Location::Unset
        );
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            Tool::Graphviz.probe(None, || vec![program.clone()]),
            Location::Detected(program)
        );
    }
}
