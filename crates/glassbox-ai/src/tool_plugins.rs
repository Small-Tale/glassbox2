use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use tokio::process::Command;

use super::{
    Failure, MAX_MANIFEST_BYTES, Manifest, Outcome, ProviderError, Request, acp, claude, codex,
    discover, exchange, invoke,
};

/// The tool profiles Glassbox ships: Hot Sheet 2's declarations plus the review call Glassbox makes for
/// each (GB2-Z31YHP, GB2-M95XMG).
const BUNDLED: [(&str, &str); 4] = [
    ("Claude Code", include_str!("hotsheet-claude.toml")),
    ("Codex", include_str!("hotsheet-codex.toml")),
    ("OpenCode", include_str!("hotsheet-opencode.toml")),
    ("Antigravity", include_str!("hotsheet-antigravity.toml")),
];
/// Most models a runtime catalog may list.
const MAX_CATALOG_MODELS: usize = 512;
/// OpenCode reads this inline configuration; it denies the tools a review never needs, so even an agent
/// that ignores Glassbox's refused permission cannot edit, run commands or fetch (GB2-M95XMG).
const ACP_ENVIRONMENT: [(&str, &str); 1] = [(
    "OPENCODE_CONFIG_CONTENT",
    r#"{"permission":{"edit":"deny","bash":"deny","webfetch":"deny"}}"#,
)];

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
    Tool(ToolTransport),
}

#[derive(Debug, Clone)]
struct ToolTransport {
    call: Call,
    models: Models,
    /// Each model's declared effort levels; a model without any takes no effort (GB2-04KFSP).
    efforts: BTreeMap<String, Vec<String>>,
}

/// The one-shot review call Glassbox makes; Glassbox owns every argument of each.
#[derive(Debug, Clone)]
enum Call {
    /// Claude Code's `--print` structured call.
    ClaudeStructured,
    /// `codex exec` with an output schema (GB2-M95XMG).
    CodexExec,
    /// An Agent Client Protocol session started with these arguments (GB2-M95XMG).
    Acp { args: Vec<String> },
}

#[derive(Debug, Clone)]
enum Models {
    /// Declared in the profile, the default first.
    Static(Vec<String>),
    /// Listed by running the tool with these arguments, which sends no review data.
    Catalog { args: Vec<String> },
    /// GB2-8N4SEA: declared, and replaced by the tool's own aligned `id  label` listing when the detected program
    /// is the native CLI at its documented install path. An IDE launcher of the same name is never run.
    NativeCatalog {
        declared: Vec<String>,
        args: Vec<String>,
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
            Transport::Tool(tool) => tool.efforts.clone(),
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
        let Transport::Tool(tool) = &self.transport else {
            if effort.is_some() {
                return Err(ProviderError::Backend(Failure::RequestRejected));
            }
            return invoke(&self.executable, request, settings, timeout).await;
        };
        match request {
            Request::ListModels => Ok(Outcome::Models {
                models: match &tool.models {
                    Models::Static(models) => models.clone(),
                    Models::Catalog { args } => {
                        parse_catalog(&run_catalog(&self.executable, args, timeout).await?)
                    }
                    Models::NativeCatalog { declared, args } => {
                        native_models(&self.executable, declared, args, timeout).await
                    }
                },
            }),
            Request::Generate {
                model,
                system,
                prompt,
            } => {
                let known = match &tool.models {
                    Models::Static(models) => models.contains(&model),
                    // The caller checked the model against a fresh listing.
                    Models::Catalog { .. } => valid_model(&model),
                    Models::NativeCatalog { declared, .. } => {
                        declared.contains(&model) || valid_model(&model)
                    }
                };
                if !known {
                    return Err(ProviderError::Backend(Failure::UnknownModel));
                }
                if effort.is_some_and(|effort| {
                    !tool
                        .efforts
                        .get(&model)
                        .is_some_and(|levels| levels.iter().any(|level| level == effort))
                }) {
                    return Err(ProviderError::Backend(Failure::RequestRejected));
                }
                let executable = &self.executable;
                match &tool.call {
                    Call::ClaudeStructured => {
                        claude::generate(executable, &model, effort, &system, &prompt, timeout)
                            .await
                    }
                    Call::CodexExec => {
                        codex::generate(executable, &model, effort, &system, &prompt, timeout).await
                    }
                    Call::Acp { args } => {
                        let call = acp::Call {
                            executable,
                            args,
                            environment: &ACP_ENVIRONMENT,
                            model: &model,
                            effort,
                            system: &system,
                            prompt: &prompt,
                        };
                        acp::generate(call, timeout).await
                    }
                }
            }
        }
    }

    pub fn transport_id(&self) -> Option<&'static str> {
        match &self.transport {
            Transport::Manifest => None,
            Transport::Tool(tool) => Some(match tool.call {
                Call::ClaudeStructured => "hotsheet-structured-v1",
                Call::CodexExec => "codex-exec-v1",
                Call::Acp { .. } => "acp-v1",
            }),
        }
    }
}

/// Runs a tool's model catalog command in an empty directory and answers its output.
async fn run_catalog(
    executable: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<String, ProviderError> {
    if !executable.is_absolute() {
        return Err(ProviderError::Manifest(executable.into()));
    }
    let scratch = tempfile::tempdir()?;
    let mut command = Command::new(executable);
    command.current_dir(scratch.path()).args(args);
    let (status, output) = tokio::time::timeout(timeout, exchange(command, b""))
        .await
        .map_err(|_| ProviderError::Timeout)??;
    if !status.success() {
        return Err(ProviderError::ProcessFailed);
    }
    Ok(String::from_utf8_lossy(&output).into_owned())
}

/// GB2-8N4SEA: the native CLI's own models, its declared default first when it still lists it, or the declared
/// models when the program is not the native install or its listing fails or is empty.
async fn native_models(
    executable: &Path,
    declared: &[String],
    args: &[String],
    timeout: Duration,
) -> Vec<String> {
    let listed = match native_install_path() {
        Some(expected) if native_install(executable, &expected) => {
            run_catalog(executable, args, timeout).await.ok()
        }
        _ => None,
    };
    listed.map_or_else(
        || declared.to_vec(),
        |output| merged_catalog(declared, &output),
    )
}

/// The listing's ids in its order, with the declared default first; the declared models if nothing valid.
fn merged_catalog(declared: &[String], output: &str) -> Vec<String> {
    let mut listed = parse_aligned_catalog(output);
    if listed.is_empty() {
        return declared.to_vec();
    }
    if let Some(index) = declared
        .first()
        .and_then(|default| listed.iter().position(|model| model == default))
    {
        let default = listed.remove(index);
        listed.insert(0, default);
    }
    listed
}

/// Antigravity's CLI prints an id, at least two spaces or a tab, and a label. Other text is never a model id.
fn parse_aligned_catalog(output: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    output
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            let offset = line.find('\t').or_else(|| line.find("  "))?;
            let (id, label) = line.split_at(offset);
            (!label.trim().is_empty() && valid_model(id) && seen.insert(id.to_owned()))
                .then(|| id.to_owned())
        })
        .take(MAX_CATALOG_MODELS)
        .collect()
}

/// The documented native install: `~/.local/bin/agy`, or `%LOCALAPPDATA%/agy/bin/agy.exe` on Windows.
fn native_install_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("agy/bin/agy.exe"))
    }
    #[cfg(not(windows))]
    {
        Some(PathBuf::from(std::env::var_os("HOME")?).join(".local/bin/agy"))
    }
}

/// Whether the detected program is the native CLI at `expected`: a regular file there, not a link, and a native
/// executable rather than a script, as Hot Sheet 2 checks before it runs the catalog.
fn native_install(executable: &Path, expected: &Path) -> bool {
    let Ok(metadata) = executable.symlink_metadata() else {
        return false;
    };
    if !metadata.file_type().is_file() {
        return false;
    }
    match (executable.canonicalize(), expected.canonicalize()) {
        (Ok(found), Ok(documented)) if found == documented => {}
        _ => return false,
    }
    let mut magic = [0u8; 4];
    if std::fs::File::open(executable)
        .and_then(|mut file| io::Read::read_exact(&mut file, &mut magic))
        .is_err()
    {
        return false;
    }
    magic == *b"\x7fELF"
        || magic[..2] == *b"MZ"
        || matches!(
            magic,
            [0xcf, 0xfa, 0xed, 0xfe]
                | [0xfe, 0xed, 0xfa, 0xcf]
                | [0xca, 0xfe, 0xba, 0xbe]
                | [0xbe, 0xba, 0xfe, 0xca]
        )
}

fn parse_catalog(output: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    output
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            let id = line
                .split_once('\t')
                .or_else(|| line.split_once("  "))
                .map_or(line, |(id, _)| id.trim());
            (valid_model(id) && seen.insert(id.to_owned())).then(|| id.to_owned())
        })
        .take(MAX_CATALOG_MODELS)
        .collect()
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
    glassbox: Option<GlassboxReview>,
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
    args: Vec<String>,
    #[serde(default)]
    structured_call_args: Vec<String>,
    #[serde(default)]
    models: Vec<Model>,
    default_model: Option<String>,
    /// Runs the tool to list its models, as Hot Sheet 2's runtime catalog does.
    #[serde(default)]
    model_catalog_args: Vec<String>,
    /// Which program may run the catalog when models are also declared: only `native-default-install`.
    model_catalog_identity: Option<String>,
    /// How the tool takes an effort level. Glassbox passes the level in its own form, so this only says the
    /// tool has one.
    #[serde(default)]
    effort_args: Vec<String>,
}

#[derive(Deserialize)]
struct Model {
    id: String,
    #[serde(default)]
    effort_levels: Vec<String>,
}

/// Glassbox's own section of a bundled profile: the review call for a tool whose Hot Sheet 2 transport is
/// not one Glassbox speaks (GB2-M95XMG).
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GlassboxReview {
    review_call: String,
    #[serde(default)]
    review_args: Vec<String>,
}

struct ToolSpec {
    id: String,
    name: String,
    program: String,
    transport: ToolTransport,
}

/// A plain command-line word: no placeholder, whitespace or shell syntax.
fn valid_argument(argument: &str) -> bool {
    !argument.is_empty()
        && argument.len() <= 64
        && argument
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_=.".contains(&byte))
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
        glassbox,
    } = toml::from_str(contents).map_err(|_| ())?;
    let Some(drive) = drive else {
        return Ok(None);
    };
    let claude_channel =
        drive.transport == "claude-channel" && !drive.structured_call_args.is_empty();
    let call = match glassbox.as_ref().map(|review| review.review_call.as_str()) {
        Some("codex-exec") => Call::CodexExec,
        Some("acp") => Call::Acp {
            args: glassbox
                .map(|review| review.review_args)
                .unwrap_or_default(),
        },
        Some("claude-structured") if claude_channel => Call::ClaudeStructured,
        Some(_) => return Err(()),
        None if claude_channel => Call::ClaudeStructured,
        None if drive.transport == "acp" => Call::Acp {
            args: drive.args.clone(),
        },
        None => return Ok(None),
    };
    let name = product_name.unwrap_or(display_name);
    if !valid_id(&id)
        || !valid_id(&drive.program)
        || !detection.binaries.contains(&drive.program)
        || name.trim().is_empty()
        || name.len() > 256
        || name.chars().any(char::is_control)
        || drive
            .model_catalog_args
            .iter()
            .any(|argument| !valid_argument(argument))
    {
        return Err(());
    }
    if let Call::Acp { args } = &call
        && (args.is_empty() || args.iter().any(|argument| !valid_argument(argument)))
    {
        return Err(());
    }
    if matches!(call, Call::ClaudeStructured)
        && ["{prompt}", "{schema}", "{system_prompt}"]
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
    // GB2-04KFSP: Claude takes an effort only as `--effort <level>`. Codex and ACP tools take Glassbox's own
    // form, so their profiles only need to say they have one; an ACP session decides at run time.
    let takes_effort = match (&call, drive.effort_args.as_slice()) {
        (_, []) => matches!(call, Call::Acp { .. }),
        (Call::ClaudeStructured, [flag, value]) if flag == "--effort" && value == "{effort}" => {
            true
        }
        (Call::ClaudeStructured, _) => return Err(()),
        _ => true,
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
    if let Some(default) = drive.default_model {
        let index = models
            .iter()
            .position(|model| *model == default)
            .ok_or(())?;
        let default = models.remove(index);
        models.insert(0, default);
    }
    let native_catalog = drive.model_catalog_identity.as_deref() == Some("native-default-install");
    let models = if !models.is_empty() && native_catalog && !drive.model_catalog_args.is_empty() {
        Models::NativeCatalog {
            declared: models,
            args: drive.model_catalog_args,
        }
    } else if !models.is_empty() {
        Models::Static(models)
    } else if !drive.model_catalog_args.is_empty() && !matches!(call, Call::ClaudeStructured) {
        Models::Catalog {
            args: drive.model_catalog_args,
        }
    } else {
        return Err(());
    };
    Ok(Some(ToolSpec {
        id: format!("hotsheet-{id}"),
        name,
        program: drive.program,
        transport: ToolTransport {
            call,
            models,
            efforts,
        },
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
            transport: Transport::Tool(tool.transport),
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
        let mut ids = providers.keys().cloned().collect::<BTreeSet<_>>();
        for (name, contents) in BUNDLED {
            let bundled = parse_profile(contents)
                .ok()
                .flatten()
                .ok_or_else(|| ProviderError::Manifest(format!("bundled {name} profile").into()))?;
            if ids.insert(bundled.id.clone()) {
                insert_tool(&mut providers, bundled, search_path);
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_owned()).collect()
    }

    #[test]
    fn gb2_8n4sea_the_aligned_catalog_needs_an_id_and_a_label() {
        let output = "gemini-4-flash  Gemini 4 Flash\ngemini-3.8-flash-medium\tGemini 3.8 Flash\nNo label here\n\
                      bare-id\nnot an id  Label\ngemini-4-flash  Again\n  gemini-4-pro    Gemini 4 Pro  \n";
        assert_eq!(
            parse_aligned_catalog(output),
            ["gemini-4-flash", "gemini-3.8-flash-medium", "gemini-4-pro"]
        );
    }

    #[test]
    fn gb2_8n4sea_the_listing_replaces_the_declared_models_and_keeps_the_default_first() {
        let declared = strings(&["gemini-3.8-flash-medium", "gemini-3.1-pro-high"]);
        assert_eq!(
            merged_catalog(
                &declared,
                "gemini-4-flash  Gemini 4\ngemini-3.8-flash-medium  Gemini 3.8\n"
            ),
            ["gemini-3.8-flash-medium", "gemini-4-flash"]
        );
        assert_eq!(
            merged_catalog(&declared, "gemini-4-flash  Gemini 4\n"),
            ["gemini-4-flash"],
            "a retired default is no longer offered"
        );
        assert_eq!(
            merged_catalog(&declared, "unsupported output\n"),
            declared,
            "nothing valid keeps the bundled list"
        );
    }

    #[test]
    fn gb2_8n4sea_only_the_native_cli_at_its_install_path_runs_the_catalog() {
        let scratch = tempfile::tempdir().unwrap();
        let bin = scratch.path().join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let expected = bin.join("agy");
        let elsewhere = scratch.path().join("agy");
        let native = [0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0];
        std::fs::write(&expected, native).unwrap();
        std::fs::write(&elsewhere, native).unwrap();
        assert!(native_install(&expected, &expected));
        assert!(
            !native_install(&elsewhere, &expected),
            "a native binary elsewhere"
        );
        assert!(!native_install(&scratch.path().join("missing"), &expected));
        #[cfg(unix)]
        {
            let link = scratch.path().join("link-agy");
            std::os::unix::fs::symlink(&expected, &link).unwrap();
            assert!(!native_install(&link, &expected), "an application symlink");
        }
        std::fs::write(&expected, "#!/bin/sh\nexec ide \"$@\"\n").unwrap();
        assert!(
            !native_install(&expected, &expected),
            "an IDE launcher script"
        );
    }
}
