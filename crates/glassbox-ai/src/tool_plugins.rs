use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use tokio::process::Command;

use super::{
    Failure, MAX_MANIFEST_BYTES, MAX_MESSAGE_BYTES, Manifest, Outcome, ProviderError, Request,
    discover, exchange, invoke,
};

const BUNDLED_CLAUDE: &str = include_str!("hotsheet-claude.toml");
const REVIEW_SCHEMA: &str = r#"{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false}"#;

#[derive(Debug)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub executable: PathBuf,
    transport: Transport,
}

#[derive(Debug)]
enum Transport {
    Manifest,
    StructuredTool {
        models: Vec<String>,
        /// Each model's declared effort levels; a model without any takes no effort (GB2-04KFSP).
        efforts: BTreeMap<String, Vec<String>>,
    },
}

impl From<Manifest> for Provider {
    fn from(manifest: Manifest) -> Self {
        Self {
            id: manifest.id,
            name: manifest.name,
            executable: manifest.executable,
            transport: Transport::Manifest,
        }
    }
}

impl Provider {
    /// Invoke a resolved provider after the caller has approved its id and executable.
    pub async fn invoke(
        &self,
        request: Request,
        settings: BTreeMap<String, Value>,
        timeout: Duration,
    ) -> Result<Outcome, ProviderError> {
        self.invoke_with_effort(request, settings, timeout, None)
            .await
    }

    /// Each model's declared effort levels, empty for a provider that declares none (GB2-04KFSP).
    pub fn effort_levels(&self) -> BTreeMap<String, Vec<String>> {
        match &self.transport {
            Transport::Manifest => BTreeMap::new(),
            Transport::StructuredTool { efforts, .. } => efforts.clone(),
        }
    }

    /// [`Self::invoke`] with an effort level, which must be one the generating model declares.
    pub async fn invoke_with_effort(
        &self,
        request: Request,
        settings: BTreeMap<String, Value>,
        timeout: Duration,
        effort: Option<&str>,
    ) -> Result<Outcome, ProviderError> {
        let Transport::StructuredTool { models, efforts } = &self.transport else {
            if effort.is_some() {
                return Err(ProviderError::Backend(Failure::RequestRejected));
            }
            return invoke(&self.executable, request, settings, timeout).await;
        };
        match request {
            Request::ListModels => Ok(Outcome::Models {
                models: models.clone(),
            }),
            Request::Generate {
                model,
                system,
                prompt,
            } => {
                if !models.contains(&model) {
                    return Err(ProviderError::Backend(Failure::UnknownModel));
                }
                if effort.is_some_and(|effort| {
                    !efforts
                        .get(&model)
                        .is_some_and(|levels| levels.iter().any(|level| level == effort))
                }) {
                    return Err(ProviderError::Backend(Failure::RequestRejected));
                }
                generate(&self.executable, &model, effort, &system, &prompt, timeout).await
            }
        }
    }

    pub fn transport_id(&self) -> Option<&'static str> {
        match &self.transport {
            Transport::Manifest => None,
            Transport::StructuredTool { .. } => Some("hotsheet-structured-v1"),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ToolPluginIssue {
    InvalidManifest(PathBuf),
    DuplicateId { path: PathBuf, id: String },
}

pub struct ProviderRegistry {
    pub providers: BTreeMap<String, Provider>,
    pub tool_issues: Vec<ToolPluginIssue>,
}

#[derive(Deserialize)]
struct ToolManifest {
    id: String,
    display_name: String,
    product_name: Option<String>,
    detection: Detection,
    drive: Option<Drive>,
}

#[derive(Deserialize)]
struct Detection {
    #[serde(default)]
    binaries: Vec<String>,
}

#[derive(Deserialize)]
struct Drive {
    program: String,
    transport: String,
    #[serde(default)]
    structured_call_args: Vec<String>,
    #[serde(default)]
    models: Vec<Model>,
    default_model: Option<String>,
    /// How the tool takes an effort level. Glassbox passes `--effort` itself, so this only says the tool has one.
    #[serde(default)]
    effort_args: Vec<String>,
}

#[derive(Deserialize)]
struct Model {
    id: String,
    #[serde(default)]
    effort_levels: Vec<String>,
}

struct ToolSpec {
    id: String,
    name: String,
    program: String,
    models: Vec<String>,
    efforts: BTreeMap<String, Vec<String>>,
}

fn valid_id(id: &str) -> bool {
    id.len() <= 64
        && id
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn valid_model(id: &str) -> bool {
    id.len() <= 256
        && id
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._:/".contains(&byte))
}

fn parse_profile(contents: &str) -> Result<Option<ToolSpec>, ()> {
    let ToolManifest {
        id,
        display_name,
        product_name,
        detection,
        drive,
    } = toml::from_str(contents).map_err(|_| ())?;
    let Some(drive) =
        drive.filter(|d| d.transport == "claude-channel" && !d.structured_call_args.is_empty())
    else {
        return Ok(None);
    };
    let name = product_name.unwrap_or(display_name);
    if !valid_id(&id)
        || !valid_id(&drive.program)
        || !detection.binaries.contains(&drive.program)
        || name.trim().is_empty()
        || name.len() > 256
        || name.chars().any(char::is_control)
        || ["{prompt}", "{schema}", "{system_prompt}"]
            .iter()
            .any(|placeholder| {
                drive
                    .structured_call_args
                    .iter()
                    .filter(|argument| argument.as_str() == *placeholder)
                    .count()
                    != 1
            })
    {
        return Err(());
    }
    // GB2-04KFSP: Glassbox passes an effort as `--effort <level>`, the only form it accepts.
    let takes_effort = match drive.effort_args.as_slice() {
        [] => false,
        [flag, value] if flag == "--effort" && value == "{effort}" => true,
        _ => return Err(()),
    };
    let mut seen = BTreeSet::new();
    let mut models = Vec::new();
    let mut efforts = BTreeMap::new();
    for Model { id, effort_levels } in drive.models {
        if !valid_model(&id) || !seen.insert(id.clone()) {
            return Err(());
        }
        let mut levels = BTreeSet::new();
        if effort_levels
            .iter()
            .any(|level| !valid_id(level) || !levels.insert(level))
        {
            return Err(());
        }
        if takes_effort && !effort_levels.is_empty() {
            efforts.insert(id.clone(), effort_levels);
        }
        models.push(id);
    }
    if models.is_empty() {
        return Err(());
    }
    if let Some(default) = drive.default_model {
        let index = models
            .iter()
            .position(|model| *model == default)
            .ok_or(())?;
        let default = models.remove(index);
        models.insert(0, default);
    }
    Ok(Some(ToolSpec {
        id: format!("hotsheet-{id}"),
        name,
        program: drive.program,
        models,
        efforts,
    }))
}

fn installed_program(program: &str, search_path: &OsStr) -> Option<PathBuf> {
    std::env::split_paths(search_path)
        .filter(|directory| directory.is_absolute())
        .find_map(|directory| {
            let path = directory.join(format!("{program}{}", std::env::consts::EXE_SUFFIX));
            let path = path.canonicalize().ok()?;
            let metadata = path.metadata().ok()?;
            if !metadata.is_file() {
                return None;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if metadata.permissions().mode() & 0o111 == 0 {
                    return None;
                }
            }
            Some(path)
        })
}

fn insert_tool(providers: &mut BTreeMap<String, Provider>, tool: ToolSpec, search_path: &OsStr) {
    let Some(executable) = installed_program(&tool.program, search_path) else {
        return;
    };
    providers.insert(
        tool.id.clone(),
        Provider {
            id: tool.id,
            name: tool.name,
            executable,
            transport: Transport::StructuredTool {
                models: tool.models,
                efforts: tool.efforts,
            },
        },
    );
}

fn read_profile(path: &Path) -> Result<Option<ToolSpec>, ToolPluginIssue> {
    let invalid = || ToolPluginIssue::InvalidManifest(path.to_owned());
    match path.symlink_metadata() {
        Ok(metadata) if metadata.is_file() => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        _ => return Err(invalid()),
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| invalid())?
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| invalid())?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(invalid());
    }
    std::str::from_utf8(&bytes)
        .map_err(|_| ())
        .and_then(parse_profile)
        .map_err(|_| invalid())
}

/// Read Glassbox declarations and optionally detect tools from Hot Sheet plugin metadata.
/// The registry never starts a tool. Callers decide which discovered providers they trust.
pub fn discover_providers(
    manifest_directory: Option<&Path>,
    tool_directory: Option<&Path>,
    tool_search_path: Option<&OsStr>,
) -> Result<ProviderRegistry, ProviderError> {
    let mut providers: BTreeMap<_, _> = manifest_directory
        .map(discover)
        .transpose()?
        .unwrap_or_default()
        .into_iter()
        .map(|(id, manifest)| (id, manifest.into()))
        .collect();
    let mut tool_issues = Vec::new();
    if let Some(search_path) = tool_search_path {
        let bundled = parse_profile(BUNDLED_CLAUDE)
            .ok()
            .flatten()
            .ok_or_else(|| ProviderError::Manifest("bundled Claude Code profile".into()))?;
        let mut ids = providers.keys().cloned().collect::<BTreeSet<_>>();
        if ids.insert(bundled.id.clone()) {
            insert_tool(&mut providers, bundled, search_path);
        }
        if let Some(directory) = tool_directory {
            let mut entries = directory.read_dir()?.collect::<io::Result<Vec<_>>>()?;
            entries.sort_by_key(|entry| entry.file_name());
            for entry in entries {
                if !entry.file_type()?.is_dir() {
                    continue;
                }
                let path = entry.path().join("manifest.toml");
                let profile = match read_profile(&path) {
                    Ok(Some(tool)) => tool,
                    Ok(None) => continue,
                    Err(issue) => {
                        tool_issues.push(issue);
                        continue;
                    }
                };
                if !ids.insert(profile.id.clone()) {
                    tool_issues.push(ToolPluginIssue::DuplicateId {
                        path,
                        id: profile.id,
                    });
                    continue;
                }
                insert_tool(&mut providers, profile, search_path);
            }
        }
    }
    Ok(ProviderRegistry {
        providers,
        tool_issues,
    })
}

#[derive(Deserialize)]
struct StructuredReply {
    #[serde(rename = "type")]
    kind: Option<String>,
    subtype: Option<String>,
    is_error: bool,
    api_error_status: Option<u16>,
    structured_output: Option<StructuredText>,
}

impl StructuredReply {
    fn reported_api_failure(&self) -> Option<Failure> {
        if !self.is_error
            || self.kind.as_deref() != Some("result")
            || self.subtype.as_deref() != Some("success")
        {
            return None;
        }
        match self.api_error_status? {
            401 | 403 => Some(Failure::AuthenticationRequired),
            400 | 404 | 413 | 422 => Some(Failure::RequestRejected),
            429 | 502 | 503 | 504 | 529 => Some(Failure::Unavailable),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
struct StructuredText {
    text: String,
}

async fn generate(
    executable: &Path,
    model: &str,
    effort: Option<&str>,
    system: &str,
    prompt: &str,
    timeout: Duration,
) -> Result<Outcome, ProviderError> {
    if !executable.is_absolute() {
        return Err(ProviderError::Manifest(executable.into()));
    }
    if system
        .len()
        .saturating_add(prompt.len())
        .saturating_add(model.len())
        > MAX_MESSAGE_BYTES
    {
        return Err(ProviderError::MessageTooLarge);
    }
    let scratch = tempfile::tempdir()?;
    let directory = scratch.path().canonicalize()?;
    let system_file = directory.join("system.txt");
    std::fs::write(&system_file, system)?;
    // The installed manifest declares a capability. Glassbox owns the review-specific
    // arguments so a profile cannot re-enable tools or put the diff on the command line.
    let mut command = Command::new(executable);
    command
        .current_dir(directory)
        .arg("--print")
        .args([
            "--model",
            model,
            "--output-format",
            "json",
            "--json-schema",
            REVIEW_SCHEMA,
        ])
        .arg("--system-prompt-file")
        .arg(system_file)
        .args([
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            r#"{"mcpServers":{}}"#,
            "--setting-sources",
            "",
            "--settings",
            r#"{"disableAllHooks":true}"#,
            "--disable-slash-commands",
            "--no-session-persistence",
        ]);
    if let Some(effort) = effort {
        command.args(["--effort", effort]);
    }
    command.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    let (status, output) = tokio::time::timeout(timeout, exchange(command, prompt.as_bytes()))
        .await
        .map_err(|_| ProviderError::Timeout)??;
    let success = status.success();
    // GB2-P10SC5: Claude Code exits 1 after emitting a final API error result.
    if !success && status.code() != Some(1) {
        return Err(ProviderError::ProcessFailed);
    }
    let reply: StructuredReply = serde_json::from_slice(&output).map_err(|error| {
        if success {
            ProviderError::Json(error)
        } else {
            ProviderError::ProcessFailed
        }
    })?;
    if let Some(failure) = reply.reported_api_failure() {
        return Err(ProviderError::Backend(failure));
    }
    if !success {
        return Err(ProviderError::ProcessFailed);
    }
    if reply.is_error {
        return Err(ProviderError::Backend(Failure::BackendFailure));
    }
    let text = reply
        .structured_output
        .ok_or(ProviderError::ProcessFailed)?
        .text;
    Ok(Outcome::Generated { text })
}
